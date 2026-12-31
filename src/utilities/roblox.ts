/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import got, { HTTPError } from 'got'

/* ------------------------------- Definition ------------------------------- */

export type RobloxUser = {
    id: number,
    name: string,
    displayName: string,
    isBanned: boolean,
};

/**
 * Fetches a user from Roblox, or `undefined` when Roblox has no such user.
 */
export async function fetchRobloxUser(
    roblox_id: string,
): Promise<RobloxUser | undefined> {
    const response = await got.get(`https://users.roblox.com/v1/users/${encodeURIComponent(roblox_id)}`, {
        throwHttpErrors: false,
        timeout: { request: 10_000 },
    });

    /* roblox answers 400 for an id that can't exist, and 404 for one that doesn't */
    if (response.statusCode === 400 || response.statusCode === 404) return undefined;
    if (response.statusCode !== 200) throw new Error(`Roblox answered with status ${response.statusCode}`);

    return JSON.parse(response.body) as RobloxUser;
}

/**
 * Asks Open Cloud, the official API of Roblox. It allows ten times as many checks as the public
 * page, but needs a key that may read our group. Returns null when it can't be used.
 */
async function isInGroupByOpenCloud(roblox_id: string, group_id: string): Promise<boolean | null> {
    const key = process.env.BOT_ROBLOX_OPEN_CLOUD_KEY;
    if (!key) return null;

    const url = new URL(`/cloud/v2/groups/${encodeURIComponent(group_id)}/memberships`, 'https://apis.roblox.com');
    url.searchParams.set('filter', `user == 'users/${roblox_id}'`);

    try {
        const response = await got.get(url, { headers: { 'x-api-key': key }, timeout: { request: 10_000 }, retry: { limit: 0 } });
        const { groupMemberships } = JSON.parse(response.body) as { groupMemberships?: unknown[] };
        return Array.isArray(groupMemberships) ? groupMemberships.length > 0 : null;
    } catch (error) {
        console.warn('Open Cloud could not be asked for a group member:', error instanceof Error ? error.message : error);
        return null;
    }
}

/**
 * Checks whether a user is a member of a Roblox group.
 */
export async function isInRobloxGroup(
    roblox_id: string,
    group_id: string,
): Promise<boolean> {
    const official_answer = await isInGroupByOpenCloud(roblox_id, group_id);
    if (official_answer !== null) return official_answer;

    const response = await got.get(`https://groups.roblox.com/v1/users/${encodeURIComponent(roblox_id)}/groups/roles`, {
        timeout: { request: 10_000 },
    }).catch((error) => {
        /* this is how Roblox says that an account was deleted, and those are in no group */
        if (error instanceof HTTPError && error.response.statusCode === 400) return null;
        throw error;
    });
    if (!response) return false;

    const { data } = JSON.parse(response.body) as { data: { group: { id: number } }[] };

    return data.some(({ group }) => `${group.id}` === group_id);
}

/**
 * Finds the picture of a Roblox user, or `undefined` when there is none (yet).
 */
export async function fetchRobloxPicture(roblox_id: string): Promise<string | undefined> {
    const response = await got.get(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(roblox_id)}&size=150x150&format=Png`, {
        timeout: { request: 5_000 },
        retry: { limit: 0 },
    });

    const { data } = JSON.parse(response.body) as { data: { imageUrl?: string }[] };

    return data[0]?.imageUrl || undefined;
}
