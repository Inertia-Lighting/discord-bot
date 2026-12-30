/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { createNoteForUser } from '@/lib/notes/index.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { ellipseString } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'
import { DbProductsCache } from '@/utilities/productCache.js'

/* -------------------------------- Constants ------------------------------- */

const confirm_button_id = 'transfer_confirm';
const cancel_button_id = 'transfer_cancel';

/* -------------------------------- Functions ------------------------------- */

function transferEmbed(description: string, color: number) {
    return CustomEmbed.from({
        color,
        title: 'Transfer',
        description,
    });
}

async function fetchUserForTransfer(discord_user_id: string, product_code: string) {
    return await prisma.user.findUnique({
        where: {
            discordId: discord_user_id,
        },
        select: {
            id: true,
            transactions: {
                where: {
                    productCode: product_code,
                },
                orderBy: {
                    oneTimeTransferUsed: 'asc', // a product that can still be transferred comes first
                },
                select: {
                    id: true,
                    oneTimeTransferUsed: true,
                },
            },
            receivedPunishments: {
                where: {
                    punishmentType: 'blacklist',
                },
                select: {
                    id: true,
                },
            },
        },
    });
}

/**
 * Gives a product to its new owner.
 * The owner is checked again while saving, because the product might have been
 * transferred or removed while the bot was waiting for the confirmation.
 * @returns false if the product can't be transferred anymore
 */
async function changeProductOwner(
    { transaction_id, from_user_id, to_user_id, reason }: {
        transaction_id: string,
        from_user_id: string,
        to_user_id: string,
        reason: string,
    },
): Promise<boolean> {
    return await prisma.$transaction(async (tx) => {
        const { count } = await tx.transactions.updateMany({
            where: {
                id: transaction_id,
                UserId: from_user_id,
                oneTimeTransferUsed: false,
            },
            data: {
                oneTimeTransferUsed: true,
                UserId: to_user_id,
            },
        });
        if (count !== 1) return false;

        await tx.transfers.create({
            data: {
                transferReason: reason,
                TransactionId: transaction_id,
                NewUserId: to_user_id,
            },
        });

        return true;
    });
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Suggests the products of a user that can still be transferred.
 */
export async function transferableProductsAutocompleteHandler(
    interaction: Discord.AutocompleteInteraction,
    owner_discord_id: string | undefined,
): Promise<void> {
    const search_query = interaction.options.getFocused().toLowerCase();

    const db_transactions = owner_discord_id ? await prisma.transactions.findMany({
        where: {
            User: {
                discordId: owner_discord_id,
            },
            oneTimeTransferUsed: false,
        },
        select: {
            productCode: true,
        },
    }) : [];
    const transferable_product_codes = new Set(db_transactions.map((db_transaction) => db_transaction.productCode));

    const matching_products = (await DbProductsCache.fetch(false)).filter((db_product) =>
        transferable_product_codes.has(db_product.code) &&
        `${db_product.name} ${db_product.code}`.toLowerCase().includes(search_query)
    ).sort((a, b) => a.name.localeCompare(b.name));

    await interaction.respond(
        matching_products.slice(0, 25).map((db_product) => ({
            name: ellipseString(`${db_product.name}: ${db_product.code}`, 100),
            value: db_product.code,
        }))
    ).catch(console.warn);
}

/**
 * Transfers a product from one user to another.
 * Staff confirm the transfers that they start, for a self transfer the new owner has to confirm.
 */
export async function productTransferHandler(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    { from, to, product_code, reason, is_self_transfer }: {
        from: Discord.User,
        to: Discord.User,
        product_code: string,
        reason: string,
        is_self_transfer: boolean,
    },
): Promise<void> {
    if (from.id === to.id) {
        await interaction.reply({
            flags: ['Ephemeral'],
            embeds: [transferEmbed('A product cannot be transferred to the same user.', CustomEmbed.Color.Red)],
        });

        return;
    }

    await interaction.deferReply();

    const [db_from, db_to] = await Promise.all([
        fetchUserForTransfer(from.id, product_code),
        fetchUserForTransfer(to.id, product_code),
    ]);

    if (!db_from || !db_to) {
        await interaction.editReply({
            embeds: [transferEmbed(`${db_from ? to : from} was not found in the database.`, CustomEmbed.Color.Red)],
        });

        return;
    }

    const blacklisted_users = [
        ...(db_from.receivedPunishments.length > 0 ? [from] : []),
        ...(db_to.receivedPunishments.length > 0 ? [to] : []),
    ];
    if (is_self_transfer && blacklisted_users.length > 0) {
        await interaction.editReply({
            embeds: [transferEmbed('This transfer is not possible, please open a support ticket.', CustomEmbed.Color.Red)],
        });

        return;
    }

    const [db_transaction] = db_from.transactions;
    if (!db_transaction) {
        await interaction.editReply({
            embeds: [transferEmbed(`${from} does not own \`${Discord.escapeMarkdown(product_code)}\`.`, CustomEmbed.Color.Red)],
        });

        return;
    }

    if (db_transaction.oneTimeTransferUsed) {
        await interaction.editReply({
            embeds: [transferEmbed('That product was already transferred once, so it cannot be transferred again.', CustomEmbed.Color.Red)],
        });

        return;
    }

    if (db_to.transactions.length > 0) {
        await interaction.editReply({
            embeds: [transferEmbed(`${to} already owns that product.`, CustomEmbed.Color.Red)],
        });

        return;
    }

    const user_who_confirms = is_self_transfer ? to : interaction.user;

    const confirm_message = await interaction.editReply({
        embeds: [
            transferEmbed([
                `Transfer **${product_code}** from ${from} to ${to}?`,
                `${user_who_confirms} has one minute to confirm. A product can only be transferred once.`,
                ...blacklisted_users.map((user) => `**Careful:** ${user} is blacklisted.`),
            ].join('\n'), CustomEmbed.Color.Blue),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Success,
                        customId: confirm_button_id,
                        label: 'Transfer',
                    }, {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Danger,
                        customId: cancel_button_id,
                        label: 'Cancel',
                    },
                ],
            },
        ],
    });

    let button_interaction: Discord.ButtonInteraction;
    try {
        button_interaction = await confirm_message.awaitMessageComponent({
            componentType: Discord.ComponentType.Button,
            time: 60_000,
            // the user who started the transfer can cancel it, but only the right user can confirm it
            filter: (i) => i.user.id === user_who_confirms.id || (i.user.id === interaction.user.id && i.customId === cancel_button_id),
        });
    } catch {
        await interaction.editReply({
            embeds: [transferEmbed('The transfer was not confirmed in time, nothing was changed.', CustomEmbed.Color.Red)],
            components: [],
        });

        return;
    }

    await button_interaction.deferUpdate();

    if (button_interaction.customId !== confirm_button_id) {
        await interaction.editReply({
            embeds: [transferEmbed('Transfer cancelled.', CustomEmbed.Color.Red)],
            components: [],
        });

        return;
    }

    let was_transferred: boolean;
    try {
        was_transferred = await changeProductOwner({
            transaction_id: db_transaction.id,
            from_user_id: db_from.id,
            to_user_id: db_to.id,
            reason,
        });
    } catch (error) {
        console.trace(error);

        was_transferred = false;
    }

    if (!was_transferred) {
        await interaction.editReply({
            embeds: [transferEmbed('Could not complete the transfer, nothing was changed.', CustomEmbed.Color.Red)],
            components: [],
        });

        return;
    }

    if (!is_self_transfer) {
        await createNoteForUser({ discordId: from.id }, {
            note: `[SYSTEM]: Transferred ${product_code} from ${from.id} to ${to.id}.`,
            staffId: interaction.user.id,
        });
    }

    const was_logged = await sendToLoggingChannel(interaction.client, config.logging_products_manager_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Yellow,
        title: 'Inertia Lighting | Transactions Manager',
        description: [
            `${interaction.user} transferred a product from ${from} (${from.id}) to ${to} (${to.id}):`,
            `\`${product_code}\``,
        ].join('\n'),
        fields: [
            {
                name: 'Reason',
                value: ellipseString(Discord.escapeMarkdown(reason), 1024),
            },
        ],
    }));

    await interaction.editReply({
        embeds: [
            transferEmbed([
                `**${product_code}** was transferred from ${from} to ${to}.`,
                `Transaction: \`${db_transaction.id}\``,
                ...(was_logged ? [] : ['The transfer could not be written to the logging channel.']),
            ].join('\n'), CustomEmbed.Color.Green),
        ],
        components: [],
    });
}
