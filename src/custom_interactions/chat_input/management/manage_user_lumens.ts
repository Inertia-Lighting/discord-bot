/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'

/* -------------------------------- Constants ------------------------------- */

enum ManageLumensAction {
    Add = 'add',
    Remove = 'remove',
    Set = 'set',
}

/* -------------------------------- Functions ------------------------------- */

/**
 * Changes the lumens of a user, or returns `undefined` when the user isn't in the database.
 * Nobody can end up with less than 0 lumens.
 */
async function changeLumens(
    discord_id: string,
    action: ManageLumensAction,
    amount: number,
): Promise<{ before: number, after: number } | undefined> {
    return await prisma.$transaction(async (tx) => {
        /* incrementing by 0 locks the row, so a purchase at the same moment isn't lost */
        const { count } = await tx.user.updateMany({
            where: { discordId: discord_id },
            data: { lumens: { increment: 0 } },
        });
        if (count < 1) return undefined;

        const { lumens: before } = await tx.user.findUniqueOrThrow({
            where: { discordId: discord_id },
            select: { lumens: true },
        });

        const after = {
            [ManageLumensAction.Add]: before + amount,
            [ManageLumensAction.Remove]: Math.max(0, before - amount),
            [ManageLumensAction.Set]: amount,
        }[action];

        await tx.user.update({
            where: { discordId: discord_id },
            data: { lumens: after },
        });

        return { before, after };
    });
}

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'manage_user_lumens',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Used by staff to manage user lumens.',
        options: [
            {
                name: 'for',
                type: Discord.ApplicationCommandOptionType.User,
                description: 'The member who you want to manage lumens for.',
                required: true,
            }, {
                name: 'action',
                type: Discord.ApplicationCommandOptionType.String,
                description: 'The action you want to perform.',
                choices: [
                    {
                        name: 'Add',
                        value: ManageLumensAction.Add,
                    }, {
                        name: 'Remove',
                        value: ManageLumensAction.Remove,
                    }, {
                        name: 'Set',
                        value: ManageLumensAction.Set,
                    },
                ],
                required: true,
            }, {
                name: 'amount',
                type: Discord.ApplicationCommandOptionType.Integer,
                description: 'The amount of lumens to add, remove, or set.',
                minValue: 0,
                maxValue: 1_000_000,
                required: true,
            }, {
                name: 'reason',
                type: Discord.ApplicationCommandOptionType.String,
                description: 'The reason why you want to manage lumens.',
                minLength: 1,
                maxLength: 256,
                required: true,
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CompanyManagement,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const user_to_modify = interaction.options.getUser('for', true);
        const action_to_perform = interaction.options.getString('action', true) as ManageLumensAction;
        const amount_to_modify_by = interaction.options.getInteger('amount', true);
        const reason = interaction.options.getString('reason', true);

        /* ensure the action to perform is valid */
        if (!Object.values(ManageLumensAction).includes(action_to_perform)) {
            await interaction.editReply({
                embeds: [
                    CustomEmbed.from({
                        color: CustomEmbed.Color.Yellow,
                        description: `Invalid action: \`${action_to_perform}\``,
                    }),
                ],
            }).catch(console.warn);

            return;
        }

        let lumens_change: { before: number, after: number } | undefined;
        try {
            lumens_change = await changeLumens(user_to_modify.id, action_to_perform, amount_to_modify_by);
        } catch (error) {
            console.trace(error);

            await interaction.editReply({
                embeds: [
                    CustomEmbed.from({
                        color: CustomEmbed.Color.Red,
                        title: 'Error',
                        description: `Could not ${action_to_perform} lumens for ${user_to_modify}, nothing was changed.`,
                    }),
                ],
            }).catch(console.warn);

            return;
        }

        /* check if the user exists */
        if (!lumens_change) {
            await interaction.editReply({
                embeds: [
                    CustomEmbed.from({
                        color: CustomEmbed.Color.Yellow,
                        description: `${user_to_modify} does not exist in the database!`,
                    }),
                ],
            }).catch(console.warn);

            return;
        }


        const action_color = {
            [ManageLumensAction.Add]: CustomEmbed.Color.Green,
            [ManageLumensAction.Remove]: CustomEmbed.Color.Red,
            [ManageLumensAction.Set]: CustomEmbed.Color.Brand,
        }[action_to_perform];
        const action_description = {
            [ManageLumensAction.Add]: `added \`${amount_to_modify_by}\` lumens to ${user_to_modify}.`,
            [ManageLumensAction.Remove]: `removed \`${lumens_change.before - lumens_change.after}\` lumens from ${user_to_modify}.`,
            [ManageLumensAction.Set]: `set the lumens of ${user_to_modify}.`,
        }[action_to_perform];
        const change_fields = [
            {
                name: 'Lumens',
                value: `\`${lumens_change.before}\` → \`${lumens_change.after}\``,
            }, {
                name: 'Reason',
                value: Discord.escapeMarkdown(reason),
            },
        ];

        /* log the change, just like changes to somebody's products */
        let logged = true;
        try {
            const logging_channel = await interaction.client.channels.fetch(config.logging_products_manager_channel_id);
            if (!logging_channel?.isSendable()) throw new Error('Unable to send to the transactions manager logging channel!');

            await logging_channel.send({
                embeds: [
                    CustomEmbed.from({
                        color: action_color,
                        title: 'Inertia Lighting | Lumens System',
                        description: `${interaction.user} ${action_description}`,
                        fields: change_fields,
                    }),
                ],
            });
        } catch (error) {
            console.trace(error);
            logged = false;
        }

        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: action_color,
                    author: {
                        icon_url: `${discord_client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | Lumens System',
                    },
                    description: [
                        `You ${action_description}`,
                        ...(logged ? [] : ['', 'The change was made, but it could not be written to the logging channel.']),
                    ].join('\n'),
                    fields: change_fields,
                }),
            ],
        }).catch(console.warn);
    },
});
