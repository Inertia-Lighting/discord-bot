/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

/* -------------------------------- Constants ------------------------------- */

const undeliverable_codes: (number | string)[] = [
    Discord.RESTJSONErrorCodes.CannotSendMessagesToThisUser,
    Discord.RESTJSONErrorCodes.UnknownUser,
];

/* ------------------------------- Definition ------------------------------- */

/** This person can't get direct messages from the bot, so trying again is pointless. */
export function isUndeliverable(error: unknown): boolean {
    return error instanceof Discord.DiscordAPIError && undeliverable_codes.includes(error.code);
}
