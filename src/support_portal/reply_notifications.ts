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

import { isUndeliverable } from './direct_messages.js'
import { findRoleMembers } from './role_members.js'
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

/**
 * The reply itself is left out on purpose: tickets can contain private details, and those stay in the support portal.
 */
function ticketReplyMessage(reply: TicketReply): Discord.MessageCreateOptions {
    const title = Discord.escapeMarkdown(reply.ticket_title.replace(/\s+/g, ' ').trim().slice(0, 200)) || 'your ticket';

    return {
        embeds: [
            CustomEmbed.from({
                title: 'Our support team replied to you',
                description: [
                    `There is a new reply on **${title}** (ticket #${reply.ticket_number}).`,
                    '',
                    'Open the ticket to read it and to answer. We can\'t see messages that you send to this bot.',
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
                        url: `${config.support_portal_url}/support/${reply.ticket_id}`,
                    },
                ],
            },
        ],
        allowedMentions: { parse: [] },
    };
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

    const handle = async (request: http.IncomingMessage): Promise<number | object> => {
        if (request.method !== 'POST' || !['/support-portal/reply', '/support-portal/roles', '/support-portal/staff', '/support-portal/transfer'].includes(`${request.url}`)) return 404;

        const body = await readBody(request);
        if (!body) return 413;
        if (!isSignedBySupportPortal(secret, body, request.headers['x-hub-signature'])) return 401;

        if (request.url === '/support-portal/roles') return await findRoleMembers(client, body) ?? 400;
        if (request.url === '/support-portal/staff') {
            const ticket = parseStaffTicket(body);
            if (!ticket) return 400;

            await announceTicketToStaff(client, ticket);
            return 200;
        }

        if (request.url === '/support-portal/transfer') {
            const transfer = parseTransfer(body);
            if (!transfer) return 400;

            return await logTransfer(client, transfer) ? 200 : 502;
        }

        const reply = parseTicketReply(body);
        if (!reply) return 400;
        if (announced_replies.has(reply.reply_id)) return 200;

        announced_replies.add(reply.reply_id);
        if (announced_replies.size > max_remembered_replies) announced_replies.delete(announced_replies.values().next().value!);

        try {
            await client.users.send(reply.discord_id, ticketReplyMessage(reply));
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
