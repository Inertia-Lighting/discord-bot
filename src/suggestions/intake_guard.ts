// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// Keeps the "Make a suggestion" channel free of typed messages, including those of staff.

import * as Discord from 'discord.js';

import { typedInIntakeDirectMessage, typedInIntakeNotice } from '@/suggestions/messages.js';

// ------------------------------------------------------------//

/** how long the notice in the channel stays up before the bot removes it */
const NOTICE_LIFETIME_MS = 10_000;

/**
 * Deletes a message typed in the intake channel and tells its author how to make a suggestion.
 *
 * The deletion is logged by the message delete event, like any other deleted message.
 * Discord only allows replies that one member can see in answer to a button or command,
 * so the author gets a direct message, and a notice in the channel that removes itself.
 */
export async function removeMessageTypedInIntake(message: Discord.Message<true>): Promise<void> {
    await message.delete();

    /* "pinned a message" and the like; nobody typed those */
    if (message.system) return;

    /* members can have direct messages turned off; the notice in the channel still reaches them */
    await message.author.send(typedInIntakeDirectMessage(message.content)).catch(() => null);

    const notice = await message.channel.send(typedInIntakeNotice(message.author.id));
    setTimeout(() => {
        notice.delete().catch(console.trace);
    }, NOTICE_LIFETIME_MS);
}
