/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import got from 'got'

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
 * Checks whether a user is a member of a Roblox group.
 */
export async function isInRobloxGroup(
    roblox_id: string,
    group_id: string,
): Promise<boolean> {
    const response = await got.get(`https://groups.roblox.com/v1/users/${encodeURIComponent(roblox_id)}/groups/roles`, {
        timeout: { request: 10_000 },
    });

    const { data } = JSON.parse(response.body) as { data: { group: { id: number } }[] };

    return data.some(({ group }) => `${group.id}` === group_id);
}
