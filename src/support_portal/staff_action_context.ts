/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { ellipseString } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'

/* ---------------------------------- Types --------------------------------- */

/** Why nothing was done. The staff website explains each of these. */
export type ActionProblem =
    | 'not-allowed' // the staff member does not have the role for it
    | 'self' // they are the customer themselves
    | 'higher' // the customer has an equal or higher role
    | 'staff' // the staff member never verified, so it can't be written down who did it
    | 'gone' // the customer or the punishment does not exist (anymore)
    | 'not-member' // the customer is not in our discord
    | 'already' // the customer is blacklisted already
    | 'same' // the new account is the old one
    | 'taken' // the new account belongs to a customer already
    | 'owned' // the customer has one of these products already
    | 'used' // the purchase already gave someone a product
    | 'unknown' // the new account does not exist
    | 'discord'; // discord refused it

export type ActionResult = {
    /** Whether the customer got a message about it, null when they don't get one */
    told: boolean | null;
    logged: boolean;
};

/** null when it was done */
export type ActionAnswer = ActionResult & { problem: ActionProblem | null };

export const punishment_types = ['warn', 'timeout', 'kick', 'ban', 'blacklist'] as const;
export type GivenPunishment = typeof punishment_types[number];

export type StaffAction = {
    request_id: string;
    staff_id: string;
    customer_id: string;
    reason: string;
} & (
    | { action: 'punish', type: GivenPunishment, minutes: number }
    | { action: 'remove-punishment', punishment_id: string }
    | { action: 'recover', id_type: 'discordId' | 'robloxId', new_id: string }
    | { action: 'add-products', product_codes: string[], purchase_id: string, transferable: boolean }
    | { action: 'remove-product', transaction_id: string }
);

/** Everything that was checked before an action is done */
export type ActionContext = {
    client: Discord.Client<true>;
    guild: Discord.Guild;
    staff_member: Discord.GuildMember;
    /** null when the customer is not in our discord */
    customer_member: Discord.GuildMember | null;
    staff: { id: string };
    customer: { id: string, discordId: string, robloxId: string };
};

/* ------------------------------- Definition ------------------------------- */

/** Writes an action from the staff website in one of the logging channels */
export async function logStaffAction(
    { client, staff_member }: ActionContext,
    { channel_id, title, color, description, fields = {} }: {
        channel_id: string,
        title: string,
        color: number,
        /** What the staff member did, starting with a verb */
        description: string,
        fields?: Record<string, string>,
    },
): Promise<boolean> {
    return await sendToLoggingChannel(client, channel_id, CustomEmbed.from({
        color,
        title,
        description: `${staff_member} ${description}`,
        fields: Object.entries(fields).map(([name, value]) => ({ name, value: ellipseString(Discord.escapeMarkdown(value), 1024) })),
        footer: { text: 'Done on the staff website' },
    }));
}
