/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { Giveaways } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'
import { fetchPermissions } from '@/utilities/permissions.js'

import { drawAgain, inTurn, refreshAnnouncement, RobloxSilentError, startGiveaway } from './lifecycle.js'
import { messageUrl } from './messages.js'

/* -------------------------------- Constants ------------------------------- */

export const max_prize_length = 250;
export const max_description_length = 1_000;
export const max_winners = 50;
export const shortest_ms = 10_000;
export const longest_ms = 90 * 24 * 60 * 60_000;

/** A choice menu in Discord has room for this many */
export const max_prize_products = 25;

/* ---------------------------------- Types --------------------------------- */

/** Why nothing was done. The staff website explains each of these. */
export type GiveawayProblem =
    | 'not-allowed' // only management runs giveaways
    | 'not-products' // only the database role gives products away
    | 'staff' // the host never verified, so it can't be written down who gave a product
    | 'gone' // the giveaway, the channel or a product does not exist (anymore)
    | 'over' // the giveaway ended in the meantime
    | 'time' // the end is too soon, too late or before the start
    | 'given' // the winner has the prize already
    | 'nobody' // nobody else can win
    | 'roblox' // roblox does not answer
    | 'discord'; // discord refused it, for example because of the emoji on the button

export type GiveawayTexts = Pick<Giveaways, 'prize' | 'description' | 'claimText' | 'winnerCount' | 'endsAt' | 'color' | 'buttonText' | 'buttonEmoji'>;

export type NewGiveaway = GiveawayTexts & Pick<Giveaways,
    'channelId' | 'mention' | 'startsAt' | 'prizeProducts' | 'prizeChoose' | 'prizeTransferable' | 'needsVerified' | 'needsGroup' |
    'needsProducts' | 'needsAnyProduct' | 'withoutProducts' | 'needsRoles' | 'needsMemberDays' | 'allowsStaff'>;

export type GiveawayAnswer = { problem: GiveawayProblem } | { problem: null, giveaway_id: string };

/* -------------------------------- Functions ------------------------------- */

/** Management runs giveaways. Giving products away is adding products, and only the database role may do that. */
function findRefusal(staff_member: Discord.GuildMember, gives_products: boolean): GiveawayProblem | null {
    if (fetchPermissions(staff_member) < PermissionLevel.CompanyManagement) return 'not-allowed';
    if (gives_products && !staff_member.roles.cache.has(config.support_staff_database_role_id)) return 'not-products';
    return null;
}

function isGoodTime(starts_at: Date, ends_at: Date): boolean {
    const length = ends_at.getTime() - Math.max(starts_at.getTime(), Date.now());
    return length >= shortest_ms && length <= longest_ms && starts_at.getTime() - Date.now() <= longest_ms;
}

async function log(client: Discord.Client<true>, staff_member: Discord.GuildMember, did: string, giveaway: Giveaways): Promise<void> {
    await sendToLoggingChannel(client, config.logging_channel_id, CustomEmbed.from({
        title: 'Inertia Lighting | Giveaways',
        description: `${staff_member} ${did} the giveaway **${Discord.escapeMarkdown(giveaway.prize)}**${giveaway.messageId ? ` ([open](${messageUrl(giveaway)}))` : ''}.`,
    }));
}

/* ------------------------------- Definition ------------------------------- */

export function mayManageGiveaways(staff_member: Discord.GuildMember): boolean {
    return findRefusal(staff_member, false) === null;
}

export async function createGiveaway(client: Discord.Client<true>, staff_member: Discord.GuildMember, wanted: NewGiveaway): Promise<GiveawayAnswer> {
    const refusal = findRefusal(staff_member, wanted.prizeProducts.length > 0);
    if (refusal) return { problem: refusal };
    if (!isGoodTime(wanted.startsAt, wanted.endsAt)) return { problem: 'time' };

    const product_codes = [...new Set([...wanted.prizeProducts, ...wanted.needsProducts, ...wanted.withoutProducts])];
    const [existing_products, host, channel] = await Promise.all([
        prisma.products.count({ where: { code: { in: product_codes } } }),
        prisma.user.count({ where: { discordId: staff_member.id } }),
        client.channels.fetch(wanted.channelId).catch(() => null),
    ]);
    if (existing_products !== product_codes.length) return { problem: 'gone' };
    if (!channel || channel.isDMBased() || channel.guildId !== config.guild_id || !channel.isSendable()) return { problem: 'gone' };
    if (wanted.prizeProducts.length > 0 && host < 1) return { problem: 'staff' };

    const needs_account = wanted.needsGroup || product_codes.length > 0;
    const giveaway = await prisma.giveaways.create({ data: { ...wanted, needsVerified: wanted.needsVerified || needs_account, hostDiscordId: staff_member.id } });

    const is_planned = wanted.startsAt.getTime() > Date.now();
    if (!is_planned) {
        try {
            await startGiveaway(client, giveaway.id);
        } catch (error) {
            console.trace('Giveaways: failed to announce:', error);
            await prisma.giveaways.deleteMany({ where: { id: giveaway.id, status: 'scheduled' } });
            return { problem: 'discord' };
        }
    }

    await log(client, staff_member, is_planned ? 'planned' : 'started', await prisma.giveaways.findUniqueOrThrow({ where: { id: giveaway.id } }));
    return { problem: null, giveaway_id: giveaway.id };
}

/** Who can enter and what the products are stays the same, because people entered for that */
export async function editGiveaway(client: Discord.Client<true>, staff_member: Discord.GuildMember, giveaway_id: string, texts: GiveawayTexts): Promise<GiveawayAnswer> {
    return await inTurn(giveaway_id, async () => {
        const giveaway = await prisma.giveaways.findUnique({ where: { id: giveaway_id } });
        const refusal = findRefusal(staff_member, (giveaway?.prizeProducts.length ?? 0) > 0);
        if (refusal) return { problem: refusal };
        if (!giveaway) return { problem: 'gone' };
        if (giveaway.status === 'ended' || (giveaway.status === 'running' && giveaway.endsAt.getTime() <= Date.now())) return { problem: 'over' };
        if (!isGoodTime(giveaway.startsAt, texts.endsAt)) return { problem: 'time' };

        await prisma.giveaways.update({ where: { id: giveaway_id }, data: texts });
        await refreshAnnouncement(client, giveaway_id);
        await log(client, staff_member, 'changed', { ...giveaway, ...texts });
        return { problem: null, giveaway_id };
    });
}

/** The winners are drawn a few seconds later, the same way as when the time is up */
export async function endGiveaway(client: Discord.Client<true>, staff_member: Discord.GuildMember, giveaway_id: string): Promise<GiveawayAnswer> {
    const refusal = findRefusal(staff_member, false);
    if (refusal) return { problem: refusal };

    const { count } = await prisma.giveaways.updateMany({ where: { id: giveaway_id, status: 'running', endsAt: { gt: new Date() } }, data: { endsAt: new Date() } });
    const giveaway = await prisma.giveaways.findUnique({ where: { id: giveaway_id } });
    if (count < 1 || !giveaway) return { problem: giveaway ? 'over' : 'gone' };

    await log(client, staff_member, 'ended', giveaway);
    return { problem: null, giveaway_id };
}

/** Takes a giveaway away without winners. One that ended stays, because it shows who got what. */
export async function deleteGiveaway(client: Discord.Client<true>, staff_member: Discord.GuildMember, giveaway_id: string): Promise<GiveawayAnswer> {
    const refusal = findRefusal(staff_member, false);
    if (refusal) return { problem: refusal };

    return await inTurn(giveaway_id, async () => {
        const giveaway = await prisma.giveaways.findUnique({ where: { id: giveaway_id } });
        if (!giveaway) return { problem: 'gone' };
        if (giveaway.status === 'ended') return { problem: 'over' };

        await prisma.giveaways.delete({ where: { id: giveaway_id } });
        if (giveaway.messageId) {
            const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
            if (channel?.isTextBased()) await channel.messages.delete(giveaway.messageId).catch((error) => console.warn('Giveaways: can\'t delete the announcement:', error));
        }
        await log(client, staff_member, 'deleted', { ...giveaway, messageId: null });
        return { problem: null, giveaway_id };
    });
}

export async function rerollGiveaway(
    client: Discord.Client<true>,
    staff_member: Discord.GuildMember,
    giveaway_id: string,
    how: { count: number, replaces: string | null },
): Promise<{ problem: GiveawayProblem } | { problem: null, giveaway_id: string, winners: string[] }> {
    const giveaway = await prisma.giveaways.findUnique({ where: { id: giveaway_id } });
    const refusal = findRefusal(staff_member, (giveaway?.prizeProducts.length ?? 0) > 0);
    if (refusal) return { problem: refusal };
    if (!giveaway) return { problem: 'gone' };

    try {
        const winners = await drawAgain(client, giveaway_id, how);
        if (typeof winners === 'string') return { problem: winners };

        await log(client, staff_member, `drew ${winners.map((id) => Discord.userMention(id)).join(', ')} as new winner${winners.length > 1 ? 's' : ''} in`, giveaway);
        return { problem: null, giveaway_id, winners };
    } catch (error) {
        if (error instanceof RobloxSilentError) return { problem: 'roblox' };
        throw error;
    }
}
