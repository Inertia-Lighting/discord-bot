/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import config from '@/utilities/bot_config.js'

/* -------------------------------- Constants ------------------------------- */

const max_roles = 50;
const max_names = 100;
const refresh_members_ms = 30 * 60_000;

/* -------------------------------- Functions ------------------------------- */

let members_fetched_at = 0;

/** Discord only sends all members when asked. After that, the cache follows every change by itself. */
async function fetchAllMembers(guild: Discord.Guild): Promise<void> {
    if (Date.now() - members_fetched_at < refresh_members_ms) return;

    await guild.members.fetch();
    members_fetched_at = Date.now();
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Finds the usernames of members of our discord. Expects `{ "discord_ids": ["..."] }`, returns null for anything else.
 * Whoever is not a member is left out.
 */
export async function findMemberNames(client: Discord.Client<true>, body: Buffer): Promise<{ names: Record<string, string> } | null> {
    let discord_ids: unknown;
    try {
        discord_ids = JSON.parse(body.toString('utf8'))?.discord_ids;
    } catch {
        return null;
    }
    if (!Array.isArray(discord_ids) || discord_ids.length > max_names || !discord_ids.every((id) => typeof id === 'string' && /^\d{17,20}$/.test(id))) return null;

    const guild = await client.guilds.fetch(config.guild_id);
    await fetchAllMembers(guild);

    return {
        names: Object.fromEntries(discord_ids.flatMap((id: string) => {
            const member = guild.members.cache.get(id);
            return member ? [[id, member.user.username]] : [];
        })),
    };
}

/**
 * Finds who has certain roles in our discord. Expects `{ "role_ids": ["..."] }`, returns null for anything else.
 * A role that does not exist (anymore) has no members.
 */
export async function findRoleMembers(client: Discord.Client<true>, body: Buffer): Promise<{ members: Record<string, string[]> } | null> {
    let role_ids: unknown;
    try {
        role_ids = JSON.parse(body.toString('utf8'))?.role_ids;
    } catch {
        return null;
    }
    if (!Array.isArray(role_ids) || role_ids.length > max_roles || !role_ids.every((id) => typeof id === 'string' && /^\d{17,20}$/.test(id))) return null;

    const guild = await client.guilds.fetch(config.guild_id);
    await fetchAllMembers(guild);

    return {
        members: Object.fromEntries(role_ids.map((id: string) => [id, [...guild.roles.cache.get(id)?.members.keys() ?? []]])),
    };
}
