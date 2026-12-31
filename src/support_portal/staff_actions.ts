/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { fetchPermissions } from '@/utilities/permissions.js'

import { recoverAccount } from './account_recovery.js'
import { ActionAnswer, ActionContext, ActionProblem, GivenPunishment, punishment_types, StaffAction } from './staff_action_context.js'
import { addProducts, removeProduct } from './staff_products.js'
import { punish, removePunishment } from './staff_punishments.js'

/* -------------------------------- Constants ------------------------------- */

const longest_timeout_minutes = 28 * 24 * 60; // of discord
const new_id_formats = { discordId: /^\d{17,20}$/, robloxId: /^[1-9]\d{0,14}$/ };
const max_reason_length = 1_000;
const max_remembered_requests = 500;
const max_products = 200;

/* -------------------------------- Functions ------------------------------- */

/** Only null when discord says that they are not a member. Any other trouble is thrown, because then nobody knows their roles. */
async function fetchMember(guild: Discord.Guild, user_id: string): Promise<Discord.GuildMember | null> {
    try {
        return await guild.members.fetch({ user: user_id, force: true });
    } catch (error) {
        const codes: (number | string)[] = [Discord.RESTJSONErrorCodes.UnknownMember, Discord.RESTJSONErrorCodes.UnknownUser];
        if (error instanceof Discord.DiscordAPIError && codes.includes(error.code)) return null;
        throw error;
    }
}

const isAboutProducts = ({ action }: StaffAction) => action === 'add-products' || action === 'remove-product';

/** The same rules as the commands. The staff website also checks this, but the roles in discord decide. */
function isAllowedTo(staff_member: Discord.GuildMember, action: StaffAction): boolean {
    /* only the database role, whatever else someone is */
    if (isAboutProducts(action)) return staff_member.roles.cache.has(config.support_staff_database_role_id);

    const level = fetchPermissions(staff_member);
    if (level >= PermissionLevel.CompanyManagement) return true;

    if (action.action === 'recover') return level >= PermissionLevel.CustomerService && staff_member.roles.cache.has(config.support_staff_database_role_id);
    if (action.action === 'punish') return level >= PermissionLevel.Moderators && ['warn', 'timeout', 'kick'].includes(action.type);
    return false;
}

async function runStaffAction(client: Discord.Client<true>, action: StaffAction): Promise<ActionAnswer> {
    const refuse = (problem: ActionProblem): ActionAnswer => ({ problem, told: null, logged: false });

    const guild = await client.guilds.fetch(config.guild_id);
    const staff_member = await fetchMember(guild, action.staff_id);
    if (!staff_member || !isAllowedTo(staff_member, action)) return refuse('not-allowed');

    if (action.staff_id === action.customer_id) return refuse('self');
    if (!isAboutProducts(action) && (action.customer_id === guild.ownerId || action.customer_id === client.user.id)) return refuse('higher');

    const customer_member = await fetchMember(guild, action.customer_id);
    if (!isAboutProducts(action) && customer_member && staff_member.roles.highest.comparePositionTo(customer_member.roles.highest) <= 0) return refuse('higher');

    const [staff, customer] = await Promise.all([
        prisma.user.findUnique({ where: { discordId: action.staff_id }, select: { id: true } }),
        prisma.user.findUnique({ where: { discordId: action.customer_id }, select: { id: true, discordId: true, robloxId: true } }),
    ]);
    if (!staff) return refuse('staff');
    if (!customer) return refuse('gone');

    const context: ActionContext = { client, guild, staff_member, customer_member, staff, customer };
    const result = await (
        action.action === 'recover' ? recoverAccount(context, action) :
        action.action === 'punish' ? punish(context, action) :
        action.action === 'add-products' ? addProducts(context, action) :
        action.action === 'remove-product' ? removeProduct(context, action) :
        removePunishment(context, action)
    );

    return typeof result === 'string' ? refuse(result) : { problem: null, ...result };
}

function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** The ID of something in our database */
function parseId(value: unknown): string | null {
    const id = readText(value);
    return /^\w{1,40}$/.test(id) ? id : null;
}

function parsePunishment(data: { type?: unknown, minutes?: unknown }): { type: GivenPunishment, minutes: number } | null {
    const type = punishment_types.find((punishment_type) => punishment_type === data.type);
    if (!type) return null;
    if (type !== 'timeout') return { type, minutes: 0 };

    const minutes = Number(data.minutes);
    return Number.isInteger(minutes) && minutes >= 1 && minutes <= longest_timeout_minutes ? { type, minutes } : null;
}

type ActionBase = Pick<StaffAction, 'request_id' | 'staff_id' | 'customer_id' | 'reason'>;

function parseProductAction(data: Record<string, unknown>, base: ActionBase): StaffAction | null {
    if (data.action === 'remove-product') {
        const transaction_id = parseId(data.transaction_id);
        return transaction_id ? { ...base, action: 'remove-product', transaction_id } : null;
    }

    const { product_codes } = data;
    if (!Array.isArray(product_codes) || product_codes.length < 1 || product_codes.length > max_products) return null;
    if (!product_codes.every((code) => typeof code === 'string' && /^[\w-]{1,60}$/.test(code))) return null;

    const purchase_id = readText(data.purchase_id);
    if (purchase_id && !/^[\w:.-]{6,100}$/.test(purchase_id)) return null;

    return { ...base, action: 'add-products', product_codes: [...new Set<string>(product_codes)], purchase_id, transferable: data.transferable === true };
}

/* ------------------------------- Definition ------------------------------- */

export function parseStaffAction(body: Buffer): StaffAction | null {
    let data;
    try {
        data = JSON.parse(body.toString('utf8'));
    } catch {
        return null;
    }

    const base = {
        request_id: readText(data?.request_id),
        staff_id: readText(data?.staff_id),
        customer_id: readText(data?.customer_id),
        reason: readText(data?.reason),
    };
    if (!/^[\w-]{16,64}$/.test(base.request_id)) return null;
    if (![base.staff_id, base.customer_id].every((id) => /^\d{1,20}$/.test(id))) return null;
    if (base.reason.length < 1 || base.reason.length > max_reason_length) return null;

    if (data.action === 'punish') {
        const punishment = parsePunishment(data);
        return punishment && { ...base, action: 'punish', ...punishment };
    }

    if (data.action === 'remove-punishment') {
        const punishment_id = parseId(data.punishment_id);
        return punishment_id ? { ...base, action: 'remove-punishment', punishment_id } : null;
    }

    if (data.action === 'add-products' || data.action === 'remove-product') return parseProductAction(data, base);

    if (data.action === 'recover') {
        const id_type: unknown = data.id_type;
        const new_id = readText(data.new_id);
        if (id_type !== 'discordId' && id_type !== 'robloxId') return null;
        return new_id_formats[id_type].test(new_id) ? { ...base, action: 'recover', id_type, new_id } : null;
    }

    return null;
}

/* a form that is sent twice gets the same answer twice, and is done once */
const answered_requests = new Map<string, Promise<ActionAnswer>>();
let previous_action: Promise<unknown> = Promise.resolve();

/** Does what a staff member asked for on the staff website. One at a time, so nothing can change between checking and doing. */
export function doStaffAction(client: Discord.Client<true>, action: StaffAction): Promise<ActionAnswer> {
    const key = JSON.stringify(action);
    const known_answer = answered_requests.get(key);
    if (known_answer) return known_answer;

    const answer = previous_action.then(() => runStaffAction(client, action));
    previous_action = answer.catch(() => undefined);

    answered_requests.set(key, answer);
    answer.catch(() => answered_requests.delete(key)); // nobody knows the outcome, so it may be tried again
    if (answered_requests.size > max_remembered_requests) answered_requests.delete(answered_requests.keys().next().value!);

    return answer;
}
