/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'

import { isUndeliverable } from './direct_messages.js'

/* -------------------------------- Constants ------------------------------- */

const max_staff = 100;
const max_remembered_messages = 5_000;

/* ---------------------------------- Types --------------------------------- */

type StaffTicket = {
    event_id: string;
    kind: 'new' | 'moved';
    discord_ids: string[];
    queue: string;
    ticket_number: string;
    ticket_title: string;
    ticket_url: string;
    customer_name: string;
    customer_discord_id: string | null;
};

/* -------------------------------- Functions ------------------------------- */

/** One line of someone else's text, that can't format anything or ping anyone. */
function plainText(text: string, max_length: number): string {
    return Discord.escapeMarkdown(text.replace(/\s+/g, ' ').trim().slice(0, max_length));
}

function staffTicketMessage(ticket: StaffTicket): Discord.MessageCreateOptions {
    const customer = [
        plainText(ticket.customer_name, 80) || 'Unknown',
        ...(ticket.customer_discord_id ? [`(<@${ticket.customer_discord_id}>)`] : []),
    ].join(' ');

    return {
        embeds: [
            CustomEmbed.from({
                title: ticket.kind === 'new' ? 'A ticket has been raised' : 'A ticket was handed over',
                description: [
                    `**${plainText(ticket.ticket_title, 200) || 'No subject'}**`,
                    '',
                    `Ticket: #${ticket.ticket_number}`,
                    `Queue: ${plainText(ticket.queue, 80)}`,
                    `Raised by: ${customer}`,
                ].join('\n'),
            }),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Link,
                        label: 'Open ticket',
                        url: ticket.ticket_url,
                    },
                ],
            },
        ],
        allowedMentions: { parse: [] },
    };
}

/* ------------------------------- Definition ------------------------------- */

export function parseStaffTicket(body: Buffer): StaffTicket | null {
    let data;
    try {
        data = JSON.parse(body.toString('utf8'));
    } catch {
        return null;
    }

    const is_discord_id = (id: unknown): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id);

    if (!Array.isArray(data?.discord_ids) || data.discord_ids.length > max_staff || !data.discord_ids.every(is_discord_id)) return null;
    if (data.kind !== 'new' && data.kind !== 'moved') return null;
    if (!/^[\w-]{1,60}$/.test(`${data.event_id ?? ''}`) || !/^\d{1,20}$/.test(`${data.ticket_number ?? ''}`)) return null;
    if (!/^https?:\/\/\S{1,300}$/.test(`${data.ticket_url ?? ''}`)) return null;

    return {
        event_id: `${data.event_id}`,
        kind: data.kind,
        discord_ids: data.discord_ids,
        queue: `${data.queue ?? ''}`,
        ticket_number: `${data.ticket_number}`,
        ticket_title: `${data.ticket_title ?? ''}`,
        ticket_url: `${data.ticket_url}`,
        customer_name: `${data.customer_name ?? ''}`,
        customer_discord_id: is_discord_id(data.customer_discord_id) ? data.customer_discord_id : null,
    };
}

/* when one message fails, all of them are asked for again: nobody may get the same one twice */
const sent_messages = new Set<string>();

/** Throws when someone could not be reached for now, so that it is tried again. */
export async function announceTicketToStaff(client: Discord.Client<true>, ticket: StaffTicket): Promise<void> {
    const message = staffTicketMessage(ticket);
    let first_error: unknown = null;

    for (const discord_id of ticket.discord_ids) {
        const key = `${ticket.event_id}:${discord_id}`;
        if (sent_messages.has(key)) continue;

        sent_messages.add(key);
        if (sent_messages.size > max_remembered_messages) sent_messages.delete(sent_messages.values().next().value!);

        try {
            await client.users.send(discord_id, message);
        } catch (error) {
            if (isUndeliverable(error)) {
                console.warn(`Support portal: a staff member does not accept direct messages about ticket #${ticket.ticket_number}.`);
                continue;
            }

            sent_messages.delete(key);
            first_error ??= error;
        }
    }

    if (first_error) throw first_error;
}
