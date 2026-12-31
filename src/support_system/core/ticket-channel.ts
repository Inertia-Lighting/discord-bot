/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { delay } from '@/utilities/index.js'

/* ------------------------------- Definition ------------------------------- */

/**
 * Removes the priority emoji from a ticket name: `🟢-issues-123` becomes `issues-123`
 */
export function getTicketBaseName(channelName: string): string {
    return channelName.replace(/^[^a-z0-9]+-/i, '');
}

/**
 * Gets the id of the user who opened a ticket, the last part of the ticket's name
 */
export function getTicketOwnerId(channelName: string): string | null {
    return getTicketBaseName(channelName).match(/-(\d+)$/)?.[1] ?? null;
}

/**
 * Edits the name or topic of a ticket.
 *
 * Discord allows this only twice per 10 minutes. After that the edit is still made, but later.
 * Returns `false` in that case, so nobody has to wait for it.
 */
export async function editTicketChannel(
    channel: Discord.TextChannel,
    options: { name?: string, topic?: string },
): Promise<boolean> {
    return await Promise.race([
        channel.edit(options).then(() => true),
        delay(5_000).then(() => false),
    ]);
}

/**
 * Lets the roles that handle a ticket category read and answer a ticket.
 *
 * Roles that were deleted in discord are left out, otherwise discord refuses the whole ticket.
 */
export function getStaffRoleOverwrites(guild: Discord.Guild, staffRoleIds: string[]): Discord.OverwriteData[] {
    return staffRoleIds.filter((roleId) => guild.roles.cache.has(roleId)).map((roleId) => ({
        id: roleId,
        allow: [Discord.PermissionFlagsBits.ViewChannel, Discord.PermissionFlagsBits.SendMessages],
    }));
}
