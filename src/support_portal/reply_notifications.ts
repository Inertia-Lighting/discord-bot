/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import config from '@/utilities/bot_config.js'

import { fetchDiscordUser } from './account_recovery.js'
import { isUndeliverable } from './direct_messages.js'
import { findMemberNames, findRoleMembers } from './role_members.js'
import { doStaffAction, parseStaffAction } from './staff_actions.js'
import { doGiveawayAction, listGiveawayPlaces, parseGiveawayAction } from './staff_giveaways.js'
import { announceTicketToStaff, parseStaffTicket } from './staff_notifications.js'
import { logTransfer, parseTransfer } from './transfer_log.js'

/* -------------------------------- Constants ------------------------------- */

const max_body_bytes = 20_000;
const max_remembered_replies = 1_000;

/* ---------------------------------- Types --------------------------------- */

type TicketReply = {
    discord_id: string;
    ticket_id: string;
    ticket_number: string;
    ticket_title: string;
    reply_id: string;
};

/* -------------------------------- Functions ------------------------------- */

async function readBody(request: http.IncomingMessage): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > max_body_bytes) return null;
        chunks.push(chunk);
    }

    return Buffer.concat(chunks);
}

function readSecret(): string | null {
    try {
        return fs.readFileSync(config.support_portal_webhook_secret_file, 'utf8').trim() || null;
    } catch (error) {
        console.trace('Support portal: can\'t read the webhook secret, customers get no reply messages:', error);
        return null;
    }
}

function isSignedBySupportPortal(secret: string, body: Buffer, signature: unknown): boolean {
    const expected = Buffer.from(`sha1=${crypto.createHmac('sha1', secret).update(body).digest('hex')}`);
    const received = Buffer.from(`${signature ?? ''}`);

    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function parseTicketReply(body: Buffer): TicketReply | null {
    let data;
    try {
        data = JSON.parse(body.toString('utf8'));
    } catch {
        return null;
    }

    const reply: TicketReply = {
        discord_id: `${data?.discord_id ?? ''}`,
        ticket_id: `${data?.ticket_id ?? ''}`,
        ticket_number: `${data?.ticket_number ?? ''}`,
        ticket_title: `${data?.ticket_title ?? ''}`,
        reply_id: `${data?.reply_id ?? ''}`,
    };
    if (!/^\d{17,20}$/.test(reply.discord_id)) return null;
    if (![reply.ticket_id, reply.ticket_number, reply.reply_id].every((id) => /^\d{1,20}$/.test(id))) return null;

    return reply;
}

function parseUserId(body: Buffer): string | null {
    try {
        const { discord_id } = JSON.parse(body.toString('utf8'));
        return /^\d{17,20}$/.test(discord_id) ? `${discord_id}` : null;
    } catch {
        return null;
    }
}

/** Lets staff see whose account an ID is, before they use it */
async function describeDiscordUser(client: Discord.Client<true>, user_id: string): Promise<object | null> {
    const user = await fetchDiscordUser(client, user_id);

    return user && {
        name: user.displayName,
        username: user.username,
        picture: user.displayAvatarURL({ extension: 'png', size: 128 }),
        created_at: user.createdAt.toISOString(),
        bot: user.bot,
    };
}

function ticketMessage({ ticket_id, ticket_number, ticket_title }: TicketReply, title: string, lines: (ticket: string) => string[]): Discord.MessageCreateOptions {
    const subject = Discord.escapeMarkdown(ticket_title.replace(/\s+/g, ' ').trim().slice(0, 200)) || 'your ticket';

    return {
        embeds: [
            CustomEmbed.from({ title, description: lines(`**${subject}** (ticket #${ticket_number})`).join('\n') }),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Link,
                        label: 'Open ticket',
                        url: `${config.support_portal_url}/support/${ticket_id}`,
                    },
                ],
            },
        ],
        allowedMentions: { parse: [] },
    };
}

function ticketReceivedMessage(ticket: TicketReply): Discord.MessageCreateOptions {
    return ticketMessage(ticket, 'We received your ticket', (name) => [
        `Thanks, we have ${name}.`,
        '',
        'Our staff first look at how urgent it is. From then on we aim to reply within 1 day if it is urgent, 2 days for most tickets and 3 days if it can wait.',
        '',
        'Open the ticket to answer our first questions or to add something. You get a message here when our staff reply. We can\'t see messages that you send to this bot.',
    ]);
}

/**
 * The reply itself is left out on purpose: tickets can contain private details, and those stay in the support portal.
 */
function ticketReplyMessage(reply: TicketReply): Discord.MessageCreateOptions {
    return ticketMessage(reply, 'Our support team replied to you', (name) => [
        `There is a new reply on ${name}.`,
        '',
        'Open the ticket to read it and to answer. We can\'t see messages that you send to this bot.',
    ]);
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Listens for the support portal, and tells customers in a direct message that staff replied to their ticket.
 * The support portal tries again later when the answer is not a 2xx status.
 */
export function startReplyNotifications(client: Discord.Client<true>): http.Server | null {
    if (!config.support_portal_url || !config.support_portal_webhook_secret_file) return null;

    const secret = readSecret();
    if (!secret) return null;

    /* the support portal sends a reply again if our answer got lost, that must not become a second message */
    const announced_replies = new Set<string>();

    const tellCustomer = async (body: Buffer, createMessage: (reply: TicketReply) => Discord.MessageCreateOptions): Promise<number> => {
        const reply = parseTicketReply(body);
        if (!reply) return 400;
        if (announced_replies.has(reply.reply_id)) return 200;

        announced_replies.add(reply.reply_id);
        if (announced_replies.size > max_remembered_replies) announced_replies.delete(announced_replies.values().next().value!);

        try {
            await client.users.send(reply.discord_id, createMessage(reply));
        } catch (error) {
            if (isUndeliverable(error)) {
                console.warn(`Support portal: the customer of ticket #${reply.ticket_number} does not accept direct messages.`);
                return 200;
            }

            announced_replies.delete(reply.reply_id);
            throw error;
        }

        return 200;
    };

    /* what can be asked for, and the answer: a status, or something to tell with status 200 */
    const answers = new Map<string, (body: Buffer) => Promise<number | object>>([
        ['/support-portal/reply', (body) => tellCustomer(body, ticketReplyMessage)],
        ['/support-portal/received', (body) => tellCustomer(body, ticketReceivedMessage)],
        ['/support-portal/roles', async (body) => await findRoleMembers(client, body) ?? 400],
        ['/support-portal/discord-names', async (body) => await findMemberNames(client, body) ?? 400],
        ['/support-portal/staff', async (body) => {
            const ticket = parseStaffTicket(body);
            if (!ticket) return 400;

            await announceTicketToStaff(client, ticket);
            return 200;
        }],
        ['/support-portal/transfer', async (body) => {
            const transfer = parseTransfer(body);
            if (!transfer) return 400;

            return await logTransfer(client, transfer) ? 200 : 502;
        }],
        ['/support-portal/action', async (body) => {
            const action = parseStaffAction(body);
            return action ? await doStaffAction(client, action) : 400;
        }],
        ['/support-portal/giveaway', async (body) => {
            const action = parseGiveawayAction(body);
            return action ? await doGiveawayAction(client, action) : 400;
        }],
        ['/support-portal/giveaway-places', async () => await listGiveawayPlaces(client)],
        ['/support-portal/discord-user', async (body) => {
            const user_id = parseUserId(body);
            return user_id ? { user: await describeDiscordUser(client, user_id) } : 400;
        }],
    ]);

    const handle = async (request: http.IncomingMessage): Promise<number | object> => {
        const answer = answers.get(`${request.url}`);
        if (request.method !== 'POST' || !answer) return 404;

        const body = await readBody(request);
        if (!body) return 413;
        if (!isSignedBySupportPortal(secret, body, request.headers['x-hub-signature'])) return 401;

        return await answer(body);
    };

    const server = http.createServer((request, response) => {
        handle(request).catch((error) => {
            console.trace('Support portal: failed to answer:', error);
            return 502;
        }).then((answer) => {
            const status = typeof answer === 'number' ? answer : 200;
            response.writeHead(status, { 'Content-Type': 'application/json', 'Connection': 'close' }).end(typeof answer === 'number' ? '{}' : JSON.stringify(answer));
        });
    });
    server.requestTimeout = 10_000;
    server.on('error', (error) => console.trace('Support portal: can\'t listen for replies:', error));
    server.listen(config.support_portal_webhook_port, () => console.info('Support portal: listening for replies'));

    return server;
}
