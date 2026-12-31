/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import {
    createGiveaway, deleteGiveaway, editGiveaway, endGiveaway, GiveawayAnswer, GiveawayProblem, GiveawayTexts,
    max_description_length, max_prize_length, max_prize_products, max_winners, NewGiveaway, rerollGiveaway,
} from '@/giveaways/manage.js'
import config from '@/utilities/bot_config.js'
import { fetchMember } from '@/utilities/members.js'

/* ---------------------------------- Types --------------------------------- */

type StaffGiveawayAction = { request_id: string, staff_id: string } & (
    | { action: 'create', giveaway: NewGiveaway }
    | { action: 'edit', giveaway_id: string, texts: GiveawayTexts }
    | { action: 'end' | 'delete', giveaway_id: string }
    | { action: 'reroll', giveaway_id: string, count: number, replaces: string | null }
);

/* -------------------------------- Constants ------------------------------- */

const max_remembered_requests = 200;
const default_button_text = 'Enter';

const discord_id = /^\d{17,20}$/;
const product_code = /^[\w-]{1,60}$/;
const database_id = /^\w{1,40}$/;

/* --------------------------------- Reading -------------------------------- */

/* everything below returns undefined for a value that is not what it should be */

function readText(value: unknown, longest: number): string | undefined {
    const text = typeof value === 'string' ? value.trim() : '';
    return text.length <= longest ? text : undefined;
}

function readNumber(value: unknown, least: number, most: number): number | undefined {
    return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most ? value : undefined;
}

function readTime(value: unknown): Date | undefined {
    const time = new Date(typeof value === 'string' ? value : NaN);
    return Number.isNaN(time.getTime()) ? undefined : time;
}

function readList(value: unknown, format: RegExp, most: number): string[] | undefined {
    if (!Array.isArray(value) || value.length > most || !value.every((item) => typeof item === 'string' && format.test(item))) return undefined;
    return [...new Set<string>(value)];
}

/** Returns null when something in it is undefined */
function complete<T extends object>(fields: { [Key in keyof T]: T[Key] | undefined }): T | null {
    return Object.values(fields).includes(undefined) ? null : fields as T;
}

function readTexts(data: Record<string, unknown>): GiveawayTexts | null {
    return complete<GiveawayTexts>({
        prize: readText(data.prize, max_prize_length) || undefined,
        description: readText(data.description, max_description_length),
        claimText: readText(data.claim_text, 500),
        winnerCount: readNumber(data.winners, 1, max_winners),
        endsAt: readTime(data.ends_at),
        color: readNumber(data.color, 0, 0xFFFFFF),
        buttonText: readText(data.button_text ?? '', 40)?.replace(/^$/, default_button_text),
        buttonEmoji: readText(data.button_emoji ?? '', 100),
    });
}

function readNewGiveaway(data: Record<string, unknown>): NewGiveaway | null {
    const texts = readTexts(data);
    const mention = readText(data.mention ?? '', 20);
    const prize_products = readList(data.prize_products, product_code, max_prize_products);
    const choose = readNumber(data.prize_choose, 0, max_prize_products);
    const rest = complete<Omit<NewGiveaway, keyof GiveawayTexts>>({
        channelId: readList([data.channel_id], discord_id, 1)?.[0],
        mention: mention !== undefined && /^(everyone|here|\d{17,20})?$/.test(mention) ? mention : undefined,
        startsAt: data.starts_at ? readTime(data.starts_at) : new Date(),
        prizeProducts: prize_products,
        /* choosing all of them is the same as getting all of them */
        prizeChoose: choose !== undefined && prize_products && choose >= prize_products.length ? 0 : choose,
        prizeTransferable: data.prize_transferable === true,
        needsVerified: data.needs_verified === true,
        needsGroup: data.needs_group === true,
        needsProducts: readList(data.needs_products, product_code, 50),
        needsAnyProduct: data.needs_any_product === true,
        withoutProducts: readList(data.without_products, product_code, 50),
        needsRoles: readList(data.needs_roles, discord_id, 10),
        needsMemberDays: readNumber(data.needs_member_days, 0, 3_650),
        allowsStaff: data.allows_staff === true,
    });

    return texts && rest && { ...texts, ...rest };
}

function readReroll(data: Record<string, unknown>): { count: number, replaces: string | null } | null {
    return complete<{ count: number, replaces: string | null }>({
        count: readNumber(data.count, 1, 10),
        replaces: data.replaces ? readList([data.replaces], database_id, 1)?.[0] : null,
    });
}

/* -------------------------------- Functions ------------------------------- */

async function run(client: Discord.Client<true>, asked: StaffGiveawayAction): Promise<GiveawayAnswer> {
    const guild = await client.guilds.fetch(config.guild_id);
    const staff_member = await fetchMember(guild, asked.staff_id);
    if (!staff_member) return { problem: 'not-allowed' satisfies GiveawayProblem };

    switch (asked.action) {
        case 'create': return await createGiveaway(client, staff_member, asked.giveaway);
        case 'edit': return await editGiveaway(client, staff_member, asked.giveaway_id, asked.texts);
        case 'end': return await endGiveaway(client, staff_member, asked.giveaway_id);
        case 'delete': return await deleteGiveaway(client, staff_member, asked.giveaway_id);
        default: return await rerollGiveaway(client, staff_member, asked.giveaway_id, asked);
    }
}

/* ------------------------------- Definition ------------------------------- */

export function parseGiveawayAction(body: Buffer): StaffGiveawayAction | null {
    let data;
    try {
        data = JSON.parse(body.toString('utf8'));
    } catch {
        return null;
    }

    const base = { request_id: readText(data?.request_id, 64) ?? '', staff_id: readText(data?.staff_id, 20) ?? '' };
    if (!/^[\w-]{16,64}$/.test(base.request_id) || !discord_id.test(base.staff_id)) return null;

    if (data.action === 'create') {
        const giveaway = readNewGiveaway(data);
        return giveaway && { ...base, action: 'create', giveaway };
    }

    const giveaway_id = readList([data.giveaway_id], database_id, 1)?.[0];
    if (!giveaway_id) return null;

    if (data.action === 'edit') {
        const texts = readTexts(data);
        return texts && { ...base, action: 'edit', giveaway_id, texts };
    }
    if (data.action === 'reroll') {
        const how = readReroll(data);
        return how && { ...base, action: 'reroll', giveaway_id, ...how };
    }
    return data.action === 'end' || data.action === 'delete' ? { ...base, action: data.action, giveaway_id } : null;
}

/* a form that is sent twice gets the same answer twice, and is done once */
const answered_requests = new Map<string, Promise<GiveawayAnswer>>();

/** Does what a staff member asked for on the staff website */
export function doGiveawayAction(client: Discord.Client<true>, asked: StaffGiveawayAction): Promise<GiveawayAnswer> {
    const key = `${asked.staff_id}:${asked.request_id}`;
    const known_answer = answered_requests.get(key);
    if (known_answer) return known_answer;

    const answer = run(client, asked);
    answered_requests.set(key, answer);
    /* nothing was done, so the same form may be corrected and sent again */
    answer.then(({ problem }) => problem && answered_requests.delete(key), () => answered_requests.delete(key));
    if (answered_requests.size > max_remembered_requests) answered_requests.delete(answered_requests.keys().next().value!);

    return answer;
}

/** The channels and roles that staff can choose from for a giveaway */
export async function listGiveawayPlaces(client: Discord.Client<true>): Promise<object> {
    const guild = await client.guilds.fetch(config.guild_id);
    const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);

    return {
        channel_id: config.giveaways_channel_id,
        channels: [...channels.values()]
            .filter((channel) => channel?.type === Discord.ChannelType.GuildText || channel?.type === Discord.ChannelType.GuildAnnouncement)
            .filter((channel) => channel.parentId !== config.support_tickets_category_id)
            .map(({ id, name, parentId }) => ({ id, name, category: channels.get(parentId ?? '')?.name ?? '' }))
            .toSorted((a, b) => a.name.localeCompare(b.name)),
        roles: [...roles.values()]
            .filter((role) => role.id !== guild.id && !role.managed)
            .toSorted((a, b) => b.position - a.position)
            .map(({ id, name }) => ({ id, name })),
    };
}
