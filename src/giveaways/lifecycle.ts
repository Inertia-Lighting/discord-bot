/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import { randomInt, randomUUID } from 'node:crypto'

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { GiveawayEntries, Giveaways } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import { isUndeliverable } from '@/support_portal/direct_messages.js'
import config from '@/utilities/bot_config.js'
import { delay } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'
import { fetchMember } from '@/utilities/members.js'

import { checkEntrant } from './eligibility.js'
import { announcementMessage, isChoice, messageUrl, nonceOf, pingOf, winnerDirectMessage, winnersMessage } from './messages.js'

/* -------------------------------- Constants ------------------------------- */

const wait_for_roblox_ms = 15_000;

const has_won = { wonAt: { not: null }, replacedAt: null };

/* -------------------------------- Functions ------------------------------- */

const queues = new Map<string, Promise<unknown>>();

/** Everything that changes a giveaway waits for its turn, so for example nobody is drawn twice */
export function inTurn<T>(giveaway_id: string, work: () => Promise<T>): Promise<T> {
    const result = (queues.get(giveaway_id) ?? Promise.resolve()).then(work);
    const settled = result.catch(() => undefined).then(() => {
        if (queues.get(giveaway_id) === settled) queues.delete(giveaway_id);
    });
    queues.set(giveaway_id, settled);
    return result;
}

async function fetchChannel(client: Discord.Client<true>, channel_id: string): Promise<Discord.GuildTextBasedChannel> {
    const channel = await client.channels.fetch(channel_id);
    if (!channel?.isSendable() || channel.isDMBased()) throw new Error(`Unable to send messages to the giveaway channel: ${channel_id}`);
    return channel;
}

/** A random order, from a source that can't be predicted */
function shuffle<T>(items: T[]): T[] {
    const shuffled = [...items];
    for (let last = shuffled.length - 1; last > 0; last--) {
        const other = randomInt(last + 1);
        [shuffled[last], shuffled[other]] = [shuffled[other], shuffled[last]];
    }
    return shuffled;
}

/** Nobody wins without being checked, so this waits for Roblox and gives up when it stays silent */
async function canWin(guild: Discord.Guild, giveaway: Giveaways, discord_id: string, patience: number): Promise<boolean> {
    const member = await fetchMember(guild, discord_id);
    if (!member) return false;

    for (let attempt = 1; ; attempt++) {
        const { fits, needs } = await checkEntrant(giveaway, member, true);
        if (!fits || needs.every(({ met }) => met)) return fits;
        if (attempt >= patience) throw new RobloxSilentError();
        await delay(wait_for_roblox_ms);
    }
}

async function pickWinners(client: Discord.Client<true>, giveaway: Giveaways, count: number, patience: number): Promise<GiveawayEntries[]> {
    const guild = await client.guilds.fetch(config.guild_id);
    const entries = await prisma.giveawayEntries.findMany({ where: { giveawayId: giveaway.id, wonAt: null } });

    const winners: GiveawayEntries[] = [];
    for (const entry of shuffle(entries)) {
        if (winners.length >= count) break;
        if (await canWin(guild, giveaway, entry.discordId, patience)) winners.push(entry);
    }
    return winners;
}

/* ------------------------------- Definition ------------------------------- */

export class RobloxSilentError extends Error {
    constructor() {
        super('Roblox does not answer, so the winners can\'t be checked.');
    }
}

/** Shows the newest entries, winners and texts in the channel. A message that somebody deleted stays deleted. */
export async function refreshAnnouncement(client: Discord.Client<true>, giveaway_id: string): Promise<void> {
    const giveaway = await prisma.giveaways.findUnique({
        where: { id: giveaway_id },
        include: { entries: { where: has_won, select: { discordId: true, givenAt: true } }, _count: { select: { entries: true } } },
    });
    if (!giveaway?.messageId) return;

    try {
        const channel = await fetchChannel(client, giveaway.channelId);
        await channel.messages.edit(giveaway.messageId, { ...await announcementMessage(giveaway, giveaway._count.entries, giveaway.entries), allowedMentions: { parse: [] } });
    } catch (error) {
        console.warn(`Giveaways: can't update the announcement of ${giveaway_id}:`, error instanceof Error ? error.message : error);
    }
}

/** Announces a giveaway that is planned for now */
export function startGiveaway(client: Discord.Client<true>, giveaway_id: string): Promise<void> {
    return inTurn(giveaway_id, async () => {
        const giveaway = await prisma.giveaways.findFirst({ where: { id: giveaway_id, status: 'scheduled' } });
        if (!giveaway) return;

        const channel = await fetchChannel(client, giveaway.channelId);
        const message = await channel.send({ ...await announcementMessage(giveaway, 0, []), ...pingOf(giveaway), nonce: nonceOf(giveaway.id, 'start'), enforceNonce: true });
        await prisma.giveaways.update({ where: { id: giveaway_id }, data: { status: 'running', messageId: message.id } });
    });
}

/** Puts products on the account of a winner, and only once. Whatever they have already is left out. */
export async function givePrize(client: Discord.Client<true>, giveaway: Giveaways, entry: GiveawayEntries, codes: string[]): Promise<string[] | null> {
    const [customer, host] = await Promise.all([
        prisma.user.findUnique({ where: { discordId: entry.discordId }, select: { id: true, transactions: { select: { productCode: true } } } }),
        prisma.user.findUnique({ where: { discordId: giveaway.hostDiscordId }, select: { id: true } }),
    ]);
    if (!customer) {
        console.warn(`Giveaways: a winner of ${giveaway.id} is not linked anymore, so they can't get their prize.`);
        return null;
    }

    const owned = customer.transactions.map(({ productCode }) => productCode);
    const products = codes.filter((code) => !owned.includes(code));
    const new_transactions = products.map((product_code) => ({
        UserId: customer.id,
        transactionType: 'system' as const,
        transactionAmount: '0',
        productCode: product_code,
        purchaseId: `SYSTEM_GIVEAWAY_${giveaway.id}_${randomUUID()}`,
        oneTimeTransferUsed: !giveaway.prizeTransferable,
    }));

    const is_given = await prisma.$transaction(async (database) => {
        const { count } = await database.giveawayEntries.updateMany({ where: { id: entry.id, givenAt: null, ...has_won }, data: { givenAt: new Date(), products } });
        if (count < 1) return false;

        await database.transactions.createMany({ data: new_transactions });
        if (host && products.length > 0) {
            await database.notes.create({
                data: { note: `[SYSTEM]: Added ${products.join(', ')}. Reason: won the giveaway "${giveaway.prize}"`, notedUserId: customer.id, staffUserId: host.id },
            });
        }
        return true;
    });
    if (!is_given) return null;

    await sendToLoggingChannel(client, config.logging_products_manager_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Green,
        title: 'Inertia Lighting | Transactions Manager',
        description: `${Discord.userMention(entry.discordId)} (${entry.discordId}) got ${products.map((code) => `\`${code}\``).join(', ') || 'nothing new'} from the giveaway **${Discord.escapeMarkdown(giveaway.prize)}**, hosted by ${Discord.userMention(giveaway.hostDiscordId)}.`,
    }));
    return products;
}

async function tellWinner(client: Discord.Client<true>, giveaway: Giveaways, discord_id: string): Promise<void> {
    try {
        await client.users.send(discord_id, winnerDirectMessage(giveaway, messageUrl(giveaway)));
    } catch (error) {
        if (!isUndeliverable(error)) console.warn('Giveaways: a winner could not be told in a direct message:', error);
    }
}

/** Gives the prizes, and announces the winners that were not announced yet. Goes on where it stopped when something went wrong before. */
async function announceWinners(client: Discord.Client<true>, giveaway_id: string): Promise<void> {
    const giveaway = await prisma.giveaways.findFirst({ where: { id: giveaway_id, status: 'ended', announcedAt: null }, include: { entries: { where: has_won } } });
    if (!giveaway) return;

    if (giveaway.prizeProducts.length > 0 && !isChoice(giveaway)) {
        for (const winner of giveaway.entries.filter(({ givenAt }) => !givenAt)) await givePrize(client, giveaway, winner, giveaway.prizeProducts);
    }

    const new_winners = giveaway.entries.filter(({ announcedAt }) => !announcedAt);
    const winner_ids = new_winners.map(({ discordId }) => discordId);
    const channel = await fetchChannel(client, giveaway.channelId);
    await channel.send(winnersMessage(giveaway, winner_ids));

    const now = new Date();
    await prisma.$transaction([
        prisma.giveawayEntries.updateMany({ where: { id: { in: new_winners.map(({ id }) => id) } }, data: { announcedAt: now } }),
        prisma.giveaways.update({ where: { id: giveaway_id }, data: { announcedAt: now } }),
    ]);

    await refreshAnnouncement(client, giveaway_id);
    await Promise.all(winner_ids.map((discord_id) => tellWinner(client, giveaway, discord_id)));
}

/** Draws the winners of a giveaway that is over, and announces them */
export function finishGiveaway(client: Discord.Client<true>, giveaway_id: string): Promise<void> {
    return inTurn(giveaway_id, async () => {
        const giveaway = await prisma.giveaways.findFirst({ where: { id: giveaway_id, status: 'running', endsAt: { lte: new Date() } } });
        if (giveaway) {
            const winners = await pickWinners(client, giveaway, giveaway.winnerCount, 8);
            const winner_entries = { id: { in: winners.map(({ id }) => id) } };
            await prisma.$transaction(async (database) => {
                /* during an update two bots run for a moment, only one of them may save its winners */
                const { count } = await database.giveaways.updateMany({ where: { id: giveaway_id, status: 'running' }, data: { status: 'ended' } });
                if (count > 0) await database.giveawayEntries.updateMany({ where: winner_entries, data: { wonAt: new Date() } });
            });
        }

        await announceWinners(client, giveaway_id);
    });
}

/** Draws other winners. With `replaces`, that winner loses the prize, but only when there is somebody else. */
export function drawAgain(client: Discord.Client<true>, giveaway_id: string, { count, replaces }: { count: number, replaces: string | null }): Promise<string[] | 'gone' | 'given' | 'nobody'> {
    return inTurn(giveaway_id, async () => {
        const giveaway = await prisma.giveaways.findFirst({ where: { id: giveaway_id, status: 'ended', announcedAt: { not: null } } });
        if (!giveaway) return 'gone';

        const replaced = replaces ? await prisma.giveawayEntries.findFirst({ where: { id: replaces, giveawayId: giveaway_id, ...has_won } }) : null;
        if (replaces && !replaced) return 'gone';
        if (replaced?.givenAt) return 'given';

        const winners = await pickWinners(client, giveaway, replaced ? 1 : count, 1);
        if (winners.length < 1) return 'nobody';

        const now = new Date();
        const winner_entries = { id: { in: winners.map(({ id }) => id) } };
        const is_saved = await prisma.$transaction(async (database) => {
            if (replaced) {
                /* they may have chosen their prize in the meantime */
                const { count: replaced_count } = await database.giveawayEntries.updateMany({ where: { id: replaced.id, givenAt: null, ...has_won }, data: { replacedAt: now } });
                if (replaced_count < 1) return false;
            }
            await database.giveawayEntries.updateMany({ where: winner_entries, data: { wonAt: now } });
            await database.giveaways.update({ where: { id: giveaway_id }, data: { announcedAt: null } });
            return true;
        });
        if (!is_saved) return 'given';

        /* the winners are saved, so when this fails it is done again a moment later */
        await announceWinners(client, giveaway_id).catch((error) => console.trace('Giveaways: failed to announce new winners:', error));
        return winners.map(({ discordId }) => discordId);
    });
}
