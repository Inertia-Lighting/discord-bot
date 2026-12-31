/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'

import { ActionContext, ActionProblem, ActionResult, GivenPunishment, logStaffAction } from './staff_action_context.js'

/* -------------------------------- Constants ------------------------------- */

const years_on_record: Record<Exclude<GivenPunishment, 'timeout'>, number> = { warn: 1, kick: 1, ban: 10, blacklist: 10 };

const done_to_customer: Record<Exclude<GivenPunishment, 'blacklist'>, string> = {
    warn: 'You were warned in the Inertia Lighting discord',
    timeout: 'You were put in timeout in the Inertia Lighting discord',
    kick: 'You were kicked from the Inertia Lighting discord',
    ban: 'You were banned from the Inertia Lighting discord',
};

/* -------------------------------- Functions ------------------------------- */

function endOf(type: GivenPunishment, minutes: number): Date {
    if (type === 'timeout') return new Date(Date.now() + minutes * 60_000);

    const end = new Date();
    end.setFullYear(end.getFullYear() + years_on_record[type]);
    return end;
}

/** Returns false when they don't accept messages, which never stops a punishment */
async function tellCustomer({ client, customer }: ActionContext, text: string, reason: string): Promise<boolean> {
    try {
        await client.users.send(customer.discordId, {
            content: [`${text} for:`, '```', Discord.cleanCodeBlockContent(reason), '```'].join('\n'),
            allowedMentions: { parse: [] },
        });
        return true;
    } catch {
        return false;
    }
}

async function findObstacle({ customer, customer_member }: ActionContext, type: GivenPunishment): Promise<ActionProblem | null> {
    if (type === 'blacklist') {
        const blacklists = await prisma.punishments.count({ where: { punishedUserId: customer.id, punishmentType: 'blacklist' } });
        return blacklists > 0 ? 'already' : null;
    }
    if (type === 'warn' || (type === 'ban' && !customer_member)) return null;
    if (!customer_member) return 'not-member';

    /* whether the bot itself is high enough */
    const is_possible = { timeout: customer_member.moderatable, kick: customer_member.kickable, ban: customer_member.bannable }[type];
    return is_possible ? null : 'discord';
}

/* ------------------------------- Definition ------------------------------- */

/** Does the same as the commands: warn, timeout, kick, ban and blacklist add */
export async function punish(
    context: ActionContext,
    { type, minutes, reason }: { type: GivenPunishment, minutes: number, reason: string },
): Promise<ActionProblem | ActionResult> {
    const { guild, customer, customer_member, staff, staff_member } = context;

    const obstacle = await findObstacle(context, type);
    if (obstacle) return obstacle;

    /* before they are gone, because after a kick or ban the bot can't reach them anymore */
    const told = type === 'blacklist' ? null : await tellCustomer(context, type === 'timeout' ? `${done_to_customer[type]} for ${minutes} minutes` : done_to_customer[type], reason);

    try {
        const reason_in_discord = `${staff_member.user.username}: ${reason}`.slice(0, 500);
        if (type === 'timeout') await customer_member!.timeout(minutes * 60_000, reason_in_discord);
        if (type === 'kick') await customer_member!.kick(reason_in_discord);
        if (type === 'ban') await guild.members.ban(customer.discordId, { reason: reason_in_discord });
    } catch (error) {
        console.trace(error);
        return 'discord';
    }

    await prisma.punishments.create({
        data: {
            punishmentType: type,
            punishmentReason: type === 'timeout' ? `${reason} (duration: ${minutes} minutes)` : reason,
            duration: endOf(type, minutes),
            punishedUserId: customer.id,
            staffUserId: staff.id,
        },
    });

    const logged = await logStaffAction(context, {
        channel_id: config.logging_channel_id,
        title: `Moderation action: ${type}`,
        color: type === 'blacklist' ? CustomEmbed.Color.Red : CustomEmbed.Color.Orange,
        description: `gave ${Discord.userMention(customer.discordId)} (${customer.discordId}) a ${type}${type === 'timeout' ? ` of ${minutes} minutes` : ''}.`,
        fields: { Reason: reason },
    });

    return { told, logged };
}

/** Takes a punishment off the record. A ban, or a timeout that is still running, also ends in discord. */
export async function removePunishment(
    context: ActionContext,
    { punishment_id, reason }: { punishment_id: string, reason: string },
): Promise<ActionProblem | ActionResult> {
    const { guild, customer, customer_member, staff } = context;

    const punishment = await prisma.punishments.findFirst({
        where: { id: punishment_id, punishedUserId: customer.id },
        select: { punishmentType: true, punishmentReason: true },
    });
    if (!punishment) return 'gone';
    const { punishmentType: type, punishmentReason: old_reason } = punishment;
    const other_bans = await prisma.punishments.count({ where: { punishedUserId: customer.id, punishmentType: 'ban', id: { not: punishment_id }, duration: { gt: new Date() } } });

    try {
        if (type === 'ban' && other_bans === 0) await guild.members.unban(customer.discordId, reason.slice(0, 500));
        if (type === 'timeout' && customer_member?.isCommunicationDisabled()) await customer_member.timeout(null, reason.slice(0, 500));
    } catch (error) {
        const was_not_banned = error instanceof Discord.DiscordAPIError && error.code === Discord.RESTJSONErrorCodes.UnknownBan;
        if (!was_not_banned) {
            console.trace(error);
            return 'discord';
        }
    }

    /* the punishment itself is gone after this, so a note keeps what it was */
    await prisma.$transaction([
        prisma.punishments.deleteMany({
            /* someone who is blacklisted twice would otherwise still be blacklisted */
            where: { punishedUserId: customer.id, ...(type === 'blacklist' ? { punishmentType: type } : { id: punishment_id }) },
        }),
        prisma.notes.create({
            data: {
                note: type === 'blacklist' ?
                    `[SYSTEM]: Removed from the blacklist. Reason: ${reason} (was blacklisted for: ${old_reason})` :
                    `[SYSTEM]: Removed a ${type}. Reason: ${reason} (was given for: ${old_reason})`,
                notedUserId: customer.id,
                staffUserId: staff.id,
            },
        }),
    ]);

    const logged = await logStaffAction(context, {
        channel_id: config.logging_channel_id,
        title: `Moderation action removed: ${type}`,
        color: CustomEmbed.Color.Green,
        description: `removed a ${type} of ${Discord.userMention(customer.discordId)} (${customer.discordId}).`,
        fields: { Reason: reason, 'Was given for': old_reason },
    });

    return { told: null, logged };
}
