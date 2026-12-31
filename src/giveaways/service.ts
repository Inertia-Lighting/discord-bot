/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import prisma from '@/lib/prisma_client.js'

import { finishGiveaway, refreshAnnouncement, startGiveaway } from './lifecycle.js'

/* -------------------------------- Constants ------------------------------- */

const check_interval_ms = 5_000;
const first_retry_ms = 30_000;
const longest_retry_ms = 30 * 60_000;

/* -------------------------------- Functions ------------------------------- */

const working_on = new Set<string>();
const failures = new Map<string, { times: number, retry_at: number }>();
const changed = new Set<string>();

/** The number of entries is not updated on every click, because Discord only allows a few changes at once */
export function showNewEntries(giveaway_id: string): void {
    changed.add(giveaway_id);
}

/** When something fails, for example because Discord is down, it is tried again later and later */
async function workOn(giveaway_id: string, work: () => Promise<void>): Promise<void> {
    if (working_on.has(giveaway_id) || (failures.get(giveaway_id)?.retry_at ?? 0) > Date.now()) return;

    working_on.add(giveaway_id);
    try {
        await work();
        failures.delete(giveaway_id);
    } catch (error) {
        const times = (failures.get(giveaway_id)?.times ?? 0) + 1;
        failures.set(giveaway_id, { times, retry_at: Date.now() + Math.min(first_retry_ms * 2 ** (times - 1), longest_retry_ms) });
        console.trace(`Giveaways: ${giveaway_id} failed ${times} times:`, error);
    } finally {
        working_on.delete(giveaway_id);
    }
}

/* ------------------------------- Definition ------------------------------- */

/** Starts what is planned for now, and draws what is over. Everything is in the database, so a restart changes nothing. */
export async function checkGiveaways(client: Discord.Client<true>): Promise<void> {
    const now = new Date();
    const due = await prisma.giveaways.findMany({
        where: { OR: [{ status: 'scheduled', startsAt: { lte: now } }, { status: 'running', endsAt: { lte: now } }, { status: 'ended', announcedAt: null }] },
        select: { id: true, status: true },
    });
    const shown_again = [...changed];
    changed.clear();

    await Promise.all([
        ...due.map(({ id, status }) => workOn(id, () => (status === 'scheduled' ? startGiveaway(client, id) : finishGiveaway(client, id)))),
        ...shown_again.map((id) => refreshAnnouncement(client, id)),
    ]);
}

export function startGiveaways(client: Discord.Client<true>): NodeJS.Timeout {
    let last_problem = '';

    return setInterval(() => {
        checkGiveaways(client).then(() => { last_problem = ''; }, (error) => {
            const problem = error instanceof Error ? error.message : `${error}`;
            if (problem !== last_problem) console.trace('Giveaways: can\'t check what is due:', error);
            last_problem = problem;
        });
    }, check_interval_ms);
}
