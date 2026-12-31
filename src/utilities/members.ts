/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

/* ------------------------------- Definition ------------------------------- */

/** Only null when discord says that they are not a member. Any other trouble is thrown, because then nobody knows their roles. */
export async function fetchMember(guild: Discord.Guild, user_id: string): Promise<Discord.GuildMember | null> {
    try {
        return await guild.members.fetch({ user: user_id, force: true });
    } catch (error) {
        const codes: (number | string)[] = [Discord.RESTJSONErrorCodes.UnknownMember, Discord.RESTJSONErrorCodes.UnknownUser];
        if (error instanceof Discord.DiscordAPIError && codes.includes(error.code)) return null;
        throw error;
    }
}
