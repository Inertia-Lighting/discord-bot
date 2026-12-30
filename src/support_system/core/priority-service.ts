/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'

import {
    PriorityConfig,
    TicketPriority,
    TicketPriorityContext,
    TicketPriorityService
} from '../types/index.js'
import { editTicketChannel, getTicketBaseName } from './ticket-channel.js'

/* ------------------------------- Definition ------------------------------- */

/**
 * Priority configurations with SLA and visual indicators
 */
const PRIORITY_CONFIGS: Record<TicketPriority, PriorityConfig> = {
    [TicketPriority.Low]: {
        priority: TicketPriority.Low,
        emoji: '🟢',
        slaHours: 24, // 1 day
        color: CustomEmbed.Color.Green,
        label: 'Low Priority'
    },
    [TicketPriority.Medium]: {
        priority: TicketPriority.Medium,
        emoji: '🟡',
        slaHours: 8, // 8 hours
        color: CustomEmbed.Color.Yellow,
        label: 'Medium Priority'
    },
    [TicketPriority.High]: {
        priority: TicketPriority.High,
        emoji: '🔴',
        slaHours: 1, // 1 hour
        color: CustomEmbed.Color.Red,
        label: 'High Priority'
    },
    [TicketPriority.OnHold]: {
        priority: TicketPriority.OnHold,
        emoji: '⏸️',
        slaHours: 0, // No SLA
        color: CustomEmbed.Color.Gray,
        label: 'On Hold'
    }
};

/**
 * Implementation of the ticket priority service with database persistence
 */
export class TicketPriorityServiceImpl implements TicketPriorityService {

    /**
     * Sets the priority for a ticket channel.
     * Returns `false` when discord will only rename the channel later.
     */
    async setPriority(channelId: string, priority: TicketPriority, setBy: Discord.GuildMember): Promise<boolean> {
        const slaDeadline = this.calculateDeadline(priority);

        // Update or create ticket priority in database
        await prisma.ticketPriorities.upsert({
            where: { channelId },
            update: {
                priority,
                slaDeadline,
                escalationStarted: null, // Reset escalation when priority changes
                escalationCount: 0,
                updatedAt: new Date()
            },
            create: {
                channelId,
                priority,
                slaDeadline,
                escalationCount: 0
            }
        });

        // Update channel name with priority emoji
        const channel = await setBy.guild.channels.fetch(channelId);
        if (channel?.isTextBased() && channel.type === Discord.ChannelType.GuildText) {
            return await this.updateChannelName(channel, priority);
        }

        return true;
    }

    /**
     * Gets the priority context for a ticket channel
     */
    async getPriority(channelId: string): Promise<TicketPriorityContext | null> {
        const ticket = await prisma.ticketPriorities.findUnique({
            where: { channelId }
        });

        if (!ticket) return null;

        return {
            channelId: ticket.channelId,
            priority: ticket.priority as TicketPriority,
            slaDeadline: ticket.slaDeadline,
            reminderCount: ticket.escalationCount
        };
    }

    /**
     * Calculates until when staff should have answered, counted from now
     */
    private calculateDeadline(priority: TicketPriority): Date {
        // OnHold tickets have no deadline, one year is effectively the same
        const hours = priority === TicketPriority.OnHold ? 365 * 24 : this.getPriorityConfig(priority).slaHours;

        return new Date(Date.now() + hours * 60 * 60 * 1000);
    }

    /**
     * Records that staff answered, so the ticket no longer waits for staff.
     * A ticket waits for staff as long as it has no `lastStaffResponse`.
     */
    async recordStaffResponse(channelId: string, answeredAt: Date): Promise<void> {
        await prisma.ticketPriorities.updateMany({
            where: { channelId },
            data: {
                lastStaffResponse: answeredAt,
                escalationStarted: null,
                escalationCount: 0
            }
        });
    }

    /**
     * Records that the ticket owner wrote something.
     * If staff had answered before, the ticket waits for staff again, with a new deadline.
     */
    async recordUserResponse(channelId: string): Promise<void> {
        const ticket = await prisma.ticketPriorities.findUnique({
            where: { channelId }
        });
        if (!ticket?.lastStaffResponse) return;

        await prisma.ticketPriorities.updateMany({
            where: { channelId },
            data: {
                lastStaffResponse: null,
                slaDeadline: this.calculateDeadline(ticket.priority as TicketPriority),
                escalationStarted: null,
                escalationCount: 0
            }
        });
    }

    /**
     * Records that staff were reminded of a ticket
     */
    async recordReminder(channelId: string): Promise<void> {
        await prisma.ticketPriorities.updateMany({
            where: { channelId },
            data: {
                escalationStarted: new Date(),
                escalationCount: { increment: 1 }
            }
        });
    }

    /**
     * Gets all tickets that wait for staff, are past their deadline, and are due for a reminder.
     * The reminder is repeated after the response time of the priority, but at most every 2 hours.
     */
    async getTicketsNeedingReminder(): Promise<TicketPriorityContext[]> {
        const now = Date.now();

        const tickets = await prisma.ticketPriorities.findMany({
            where: {
                priority: { not: TicketPriority.OnHold },
                slaDeadline: { lt: new Date(now) },
                lastStaffResponse: null
            },
            orderBy: { slaDeadline: 'asc' }
        });

        return tickets.filter(ticket => {
            if (!ticket.escalationStarted) return true;

            const repeatHours = Math.max(2, this.getPriorityConfig(ticket.priority as TicketPriority).slaHours);
            return now - ticket.escalationStarted.getTime() >= repeatHours * 60 * 60 * 1000;
        }).map(ticket => ({
            channelId: ticket.channelId,
            priority: ticket.priority as TicketPriority,
            slaDeadline: ticket.slaDeadline,
            reminderCount: ticket.escalationCount
        }));
    }

    /**
     * Removes the priority data of every ticket whose channel no longer exists
     */
    async removeClosedTickets(existingChannelIds: string[]): Promise<void> {
        const { count } = await prisma.ticketPriorities.deleteMany({
            where: {
                channelId: { notIn: existingChannelIds },
                // a ticket that was opened a moment ago may be missing from the list of channels
                createdAt: { lt: new Date(Date.now() - 60 * 60 * 1000) }
            }
        });

        if (count > 0) console.log(`Removed priority data of ${count} closed tickets`);
    }

    /**
     * Updates channel name with priority emoji.
     * Returns `false` when discord will only rename the channel later.
     */
    async updateChannelName(channel: Discord.TextChannel, priority: TicketPriority): Promise<boolean> {
        const baseName = getTicketBaseName(channel.name);

        // Validate that the base name is in the correct format (category-userid)
        if (!/^.+-.+$/.test(baseName)) {
            console.warn(`Invalid channel name format: ${channel.name}. Cannot update priority emoji.`);
            return true;
        }

        const newName = `${this.getPriorityConfig(priority).emoji}-${baseName}`;
        if (newName === channel.name) return true;

        return await editTicketChannel(channel, { name: newName });
    }

    /**
     * Gets priority configuration
     */
    getPriorityConfig(priority: TicketPriority): PriorityConfig {
        return PRIORITY_CONFIGS[priority];
    }

    /**
     * Creates a ticket priority context with default low priority
     */
    async createDefaultPriority(channelId: string): Promise<TicketPriorityContext> {
        // Create in database
        const ticket = await prisma.ticketPriorities.create({
            data: {
                channelId,
                priority: TicketPriority.Low,
                slaDeadline: this.calculateDeadline(TicketPriority.Low),
                escalationCount: 0
            }
        });

        return {
            channelId: ticket.channelId,
            priority: ticket.priority as TicketPriority,
            slaDeadline: ticket.slaDeadline,
            reminderCount: ticket.escalationCount
        };
    }

    /**
     * Removes priority context when ticket is closed
     */
    async removePriority(channelId: string): Promise<void> {
        await prisma.ticketPriorities.deleteMany({
            where: { channelId }
        }).catch((err) => {
            console.trace(`Could not remove priority data for ticket ${channelId}`, err);
        });
    }

    /**
     * Gets all priority configurations
     */
    getAllPriorityConfigs(): Record<TicketPriority, PriorityConfig> {
        return PRIORITY_CONFIGS;
    }
}
