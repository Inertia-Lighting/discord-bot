/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { Giveaways } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { fetchPermissions } from '@/utilities/permissions.js'
import { isInRobloxGroup } from '@/utilities/roblox.js'

/* -------------------------------- Constants ------------------------------- */

const day_ms = 24 * 60 * 60_000;
const remember_membership_ms = 10 * 60_000;

export const group_url = `https://www.roblox.com/groups/${config.roblox_group_id}`;

/* ---------------------------------- Types --------------------------------- */

/** One thing that somebody has to be or have to enter */
export type Need = {
    text: string;
    /** null when it can't be checked right now */
    met: boolean | null;
    /** What to do about it, when they can do something */
    fix?: string;
};

export type Entrant = {
    /** null when they never linked their Roblox account */
    user: { id: string, robloxId: string, products: string[] } | null;
    needs: Need[];
    fits: boolean;
};

/* -------------------------------- Functions ------------------------------- */

/* only members are remembered, so whoever joins the group can go on right away */
const seen_in_group = new Map<string, number>();

/** null when Roblox does not answer */
async function isInOurGroup(roblox_id: string, for_the_draw: boolean): Promise<boolean | null> {
    if (!for_the_draw && Date.now() - (seen_in_group.get(roblox_id) ?? 0) < remember_membership_ms) return true;

    try {
        const is_member = await isInRobloxGroup(roblox_id, config.roblox_group_id);
        if (is_member) seen_in_group.set(roblox_id, Date.now());
        else seen_in_group.delete(roblox_id);
        return is_member;
    } catch (error) {
        console.warn('Giveaways: Roblox can\'t tell who is in our group:', error instanceof Error ? error.message : error);
        return null;
    }
}

/** The names of products by their code */
export async function findProductNames(codes: string[]): Promise<Map<string, string>> {
    if (codes.length < 1) return new Map();

    const products = await prisma.products.findMany({ where: { code: { in: codes } }, select: { code: true, name: true } });
    return new Map(products.map(({ code, name }) => [code, name]));
}

export function listNames(codes: string[], names: Map<string, string>, last_word: 'and' | 'or'): string {
    const list = codes.map((code) => names.get(code) ?? code);
    return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${last_word} ${list.at(-1)}`;
}

/** The rules of a giveaway, as they are shown to everyone */
export function describeNeeds(giveaway: Giveaways, names: Map<string, string>): string[] {
    const { needsVerified, needsGroup, needsProducts, needsAnyProduct, withoutProducts, needsRoles, needsMemberDays, prizeProducts, allowsStaff } = giveaway;

    return [
        ...(needsVerified ? ['Link your Roblox account to your Discord account'] : []),
        ...(needsGroup ? [`Be in [our Roblox group](${group_url})`] : []),
        ...(needsProducts.length > 0 ? [`Own ${listNames(needsProducts, names, needsAnyProduct ? 'or' : 'and')}`] : []),
        ...(withoutProducts.length > 0 ? [`Do not own ${listNames(withoutProducts, names, 'or')}`] : []),
        ...(prizeProducts.length > 0 ? [prizeProducts.length === 1 ? 'Do not have the prize yet' : 'Miss at least one of the products you can win'] : []),
        ...(needsRoles.length > 0 ? [`Have the role ${needsRoles.map((role_id) => Discord.roleMention(role_id)).join(' or ')}`] : []),
        ...(needsMemberDays > 0 ? [`Be in our Discord for at least ${needsMemberDays} ${needsMemberDays === 1 ? 'day' : 'days'}`] : []),
        ...(allowsStaff ? [] : ['Our staff can\'t enter']),
    ];
}

function checkProducts(giveaway: Giveaways, owned: string[], names: Map<string, string>): Need[] {
    const { needsProducts, needsAnyProduct, withoutProducts, prizeProducts } = giveaway;
    const owns = (code: string) => owned.includes(code);

    return [
        ...(needsProducts.length > 0 ? [{
            text: `You own ${listNames(needsProducts, names, needsAnyProduct ? 'or' : 'and')}`,
            met: needsAnyProduct ? needsProducts.some(owns) : needsProducts.every(owns),
        }] : []),
        ...(withoutProducts.length > 0 ? [{ text: `You do not own ${listNames(withoutProducts, names, 'or')}`, met: !withoutProducts.some(owns) }] : []),
        ...(prizeProducts.length > 0 ? [{
            text: prizeProducts.length === 1 ? 'You do not have the prize yet' : 'You miss at least one of the products you can win',
            met: !prizeProducts.every(owns),
        }] : []),
    ];
}

function checkMember(giveaway: Giveaways, member: Discord.GuildMember): Need[] {
    const { needsRoles, needsMemberDays, allowsStaff } = giveaway;
    const may_enter_at = (member.joinedTimestamp ?? Date.now()) + needsMemberDays * day_ms;

    return [
        ...(needsRoles.length > 0 ? [{
            text: `You have the role ${needsRoles.map((role_id) => Discord.roleMention(role_id)).join(' or ')}`,
            met: needsRoles.some((role_id) => member.roles.cache.has(role_id)),
        }] : []),
        ...(needsMemberDays > 0 ? [{
            text: `You are in our Discord for at least ${needsMemberDays} ${needsMemberDays === 1 ? 'day' : 'days'}`,
            met: may_enter_at <= Date.now(),
            fix: `You can enter <t:${Math.ceil(may_enter_at / 1000)}:R>.`,
        }] : []),
        ...(!allowsStaff && fetchPermissions(member) > PermissionLevel.Public ? [{ text: 'You are not one of our staff', met: false }] : []),
    ];
}

/* ------------------------------- Definition ------------------------------- */

/** Checks whether somebody can enter a giveaway. At the draw Roblox is always asked again. */
export async function checkEntrant(giveaway: Giveaways, member: Discord.GuildMember, for_the_draw = false): Promise<Entrant> {
    const user = await prisma.user.findUnique({
        where: { discordId: member.id },
        select: {
            id: true,
            robloxId: true,
            transactions: { select: { productCode: true } },
            receivedPunishments: { where: { punishmentType: 'blacklist' }, select: { id: true }, take: 1 },
        },
    });
    const products = user?.transactions.map(({ productCode }) => productCode) ?? [];

    const needs = checkMember(giveaway, member);
    if (user && user.receivedPunishments.length > 0) needs.unshift({ text: 'You are not blacklisted', met: false, fix: `If this is wrong, open a ticket in <#${config.support_information_channel_id}>.` });

    if (user) {
        if (giveaway.needsVerified) needs.unshift({ text: 'Your Roblox account is linked', met: true });
        if (giveaway.needsGroup) {
            needs.push({ text: 'You are in our Roblox group', met: await isInOurGroup(user.robloxId, for_the_draw), fix: `[Join our group](${group_url}) with that Roblox account.` });
        }
        needs.push(...checkProducts(giveaway, products, await findProductNames([...giveaway.needsProducts, ...giveaway.withoutProducts])));
    } else if (giveaway.needsVerified) {
        needs.unshift({ text: 'Your Roblox account is linked', met: false });
    }

    return {
        user: user && { id: user.id, robloxId: user.robloxId, products },
        needs,
        fits: needs.every(({ met }) => met !== false),
    };
}
