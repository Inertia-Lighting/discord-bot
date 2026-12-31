/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { Prisma } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'

import { isUndeliverable } from './direct_messages.js'
import { ActionContext, ActionProblem, ActionResult, logStaffAction } from './staff_action_context.js'

/* -------------------------------- Functions ------------------------------- */

const names = { discordId: 'Discord', robloxId: 'Roblox' } as const;

function recoveredMessage(id_type: keyof typeof names, old_id: string, new_id: string): Discord.MessageCreateOptions {
    const name = names[id_type];

    return {
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                title: 'Your account has been recovered',
                description: [
                    `Our staff moved your Inertia Lighting account to your new ${name} account. Everything you bought moved with it.`,
                    '```diff',
                    `- ${name} ID: ${old_id}`,
                    `+ ${name} ID: ${new_id}`,
                    '```',
                    'Didn\'t you ask for this? Then tell our staff right away.',
                ].join('\n'),
            }),
        ],
        allowedMentions: { parse: [] },
    };
}

/* ------------------------------- Definition ------------------------------- */

export async function fetchDiscordUser(client: Discord.Client<true>, user_id: string): Promise<Discord.User | null> {
    try {
        return await client.users.fetch(user_id, { force: true });
    } catch (error) {
        if (error instanceof Discord.DiscordAPIError && error.code === Discord.RESTJSONErrorCodes.UnknownUser) return null;
        throw error;
    }
}

/** Replaces the discord or roblox account of a customer who can't use the old one anymore */
export async function recoverAccount(
    context: ActionContext,
    { id_type, new_id, staff_id, reason }: { id_type: 'discordId' | 'robloxId', new_id: string, staff_id: string, reason: string },
): Promise<ActionProblem | ActionResult> {
    const { client, customer, staff } = context;
    const old_id = customer[id_type];

    if (new_id === old_id) return 'same';
    if (new_id === staff_id) return 'self';
    if (await prisma.user.findFirst({ where: { [id_type]: new_id }, select: { id: true } })) return 'taken';

    if (id_type === 'discordId') {
        const new_user = await fetchDiscordUser(client, new_id);
        if (!new_user || new_user.bot) return 'unknown';
    }

    try {
        const changed = await prisma.$transaction(async (tx) => {
            const { count } = await tx.user.updateMany({ where: { id: customer.id, [id_type]: old_id }, data: { [id_type]: new_id } });
            if (count !== 1) return false;

            await tx.notes.create({
                data: {
                    note: `[SYSTEM]: Updated ${id_type} from ${old_id} to ${new_id}. Reason: ${reason}`,
                    notedUserId: customer.id,
                    staffUserId: staff.id,
                },
            });
            return true;
        });
        if (!changed) return 'gone';
    } catch (error) {
        /* someone verified with the new account at the same moment */
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'taken';
        throw error;
    }

    const logged = await logStaffAction(context, {
        channel_id: config.logging_identity_manager_channel_id,
        title: 'Inertia Lighting | Account Recovery',
        color: CustomEmbed.Color.Brand,
        description: [
            `recovered the account of a customer (Discord ${customer.discordId}, Roblox ${customer.robloxId}).`,
            '```diff',
            `- ${names[id_type]} ID: ${old_id}`,
            `+ ${names[id_type]} ID: ${new_id}`,
            '```',
        ].join('\n'),
        fields: { Reason: reason },
    });

    /* the account is recovered by now, so trouble with the message is only reported */
    let told = true;
    try {
        await client.users.send(id_type === 'discordId' ? new_id : customer.discordId, recoveredMessage(id_type, old_id, new_id));
    } catch (error) {
        if (!isUndeliverable(error)) console.trace(error);
        told = false;
    }

    return { told, logged };
}
