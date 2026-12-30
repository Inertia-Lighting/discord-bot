/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import config from '@/utilities/bot_config.js'
import { getMarkdownFriendlyTimestamp } from '@/utilities/index.js'

import { TicketPriorityContext } from '../types/index.js'
import { TicketPriorityServiceImpl } from './priority-service.js'
import { getTicketOwnerId } from './ticket-channel.js'

/* -------------------------------- Constants ------------------------------- */

const check_interval_ms = 10 * 60_000;
const max_tickets_per_message = 20;

const priorityService = new TicketPriorityServiceImpl();

/* -------------------------------- Functions ------------------------------- */

/**
 * Finds out when staff answered, if the last message of a person in the ticket is from staff.
 * This also covers answers that were sent while the bot was offline.
 */
async function findUnrecordedStaffAnswer(channel: Discord.TextChannel): Promise<Date | null> {
    const messages = await channel.messages.fetch({ limit: 50 });
    const last_message = messages
        .filter((message) => !message.author.bot && !message.system)
        .sort((a, b) => b.createdTimestamp - a.createdTimestamp)
        .first();

    if (!last_message || last_message.author.id === getTicketOwnerId(channel.name)) return null;

    return last_message.createdAt;
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Forgets closed tickets, and reminds staff of the tickets that have waited too long for an answer.
 */
export async function checkTickets(client: Discord.Client<true>): Promise<void> {
    const guild = await client.guilds.fetch(config.guild_id);
    const channels = await guild.channels.fetch();

    /* without this check, an incomplete answer from discord would look like every ticket was closed */
    if (!channels.has(config.support_tickets_category_id)) throw new Error('Can\'t find the support ticket category!');

    await priorityService.removeClosedTickets(Array.from(channels.keys()));

    const overdue_tickets: TicketPriorityContext[] = [];
    for (const ticket of await priorityService.getTicketsNeedingReminder()) {
        const channel = channels.get(ticket.channelId);
        if (channel?.type !== Discord.ChannelType.GuildText) continue;
        if (channel.parentId !== config.support_tickets_category_id) continue;

        const answered_at = await findUnrecordedStaffAnswer(channel);
        if (answered_at) {
            await priorityService.recordStaffResponse(ticket.channelId, answered_at);
            continue;
        }

        overdue_tickets.push(ticket);
    }
    if (overdue_tickets.length < 1) return;

    const reminder_channel = await client.channels.fetch(config.support_tickets_reminder_channel_id);
    if (!reminder_channel?.isSendable()) throw new Error('Unable to send to the ticket reminder channel!');

    for (let i = 0; i < overdue_tickets.length; i += max_tickets_per_message) {
        const tickets = overdue_tickets.slice(i, i + max_tickets_per_message);

        await reminder_channel.send({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    title: 'Tickets waiting for an answer',
                    description: tickets.map((ticket) => {
                        const { emoji, label } = priorityService.getPriorityConfig(ticket.priority);
                        const reminder = ticket.reminderCount > 0 ? ` (reminder ${ticket.reminderCount + 1})` : '';

                        return `${emoji} ${Discord.channelMention(ticket.channelId)} - ${label}, was due <t:${getMarkdownFriendlyTimestamp(ticket.slaDeadline.getTime())}:R>${reminder}`;
                    }).join('\n'),
                }),
            ],
        });

        for (const ticket of tickets) {
            await priorityService.recordReminder(ticket.channelId);
        }
    }
}

/**
 * Keeps track of who has to answer next, for every message in a ticket.
 */
export async function recordTicketMessage(message: Discord.Message<true>): Promise<void> {
    if (message.channel.type !== Discord.ChannelType.GuildText) return;
    if (message.channel.parentId !== config.support_tickets_category_id) return;

    const owner_id = getTicketOwnerId(message.channel.name);
    if (!owner_id) return;

    if (message.author.id === owner_id) {
        await priorityService.recordUserResponse(message.channelId);
    } else {
        await priorityService.recordStaffResponse(message.channelId, message.createdAt);
    }
}

/**
 * Starts checking the tickets, now and every 10 minutes.
 */
export function startTicketReminders(client: Discord.Client<true>): void {
    if (config.support_tickets_reminder_channel_id.length < 1) {
        console.warn('BOT_SUPPORT_TICKETS_SLA_CHANNEL_ID is not set, so there are no ticket reminders.');
        return;
    }

    const check = () => checkTickets(client).catch((error) => console.trace('Failed to check the tickets:', error));

    check();
    setInterval(check, check_interval_ms);
}
