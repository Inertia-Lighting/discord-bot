/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import { randomUUID } from 'node:crypto'

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'

import { ActionContext, ActionProblem, ActionResult, logStaffAction } from './staff_action_context.js'

/* -------------------------------- Functions ------------------------------- */

/** How a purchase ID is kept in the note of an added product, so it can be found again */
const purchaseMark = (purchase_id: string) => `(purchase ${purchase_id})`;

/** One purchase gives a product once. It may be saved already, or staff may have used it to add a product before. */
async function isPurchaseUsed(purchase_id: string): Promise<boolean> {
    const [saved, noted] = await Promise.all([
        /* a purchase in our shop is saved as "id:product" */
        prisma.transactions.count({ where: { OR: [{ purchaseId: purchase_id }, { purchaseId: { startsWith: `${purchase_id}:` } }] } }),
        prisma.notes.count({ where: { note: { startsWith: '[SYSTEM]: Added ', contains: purchaseMark(purchase_id) } } }),
    ]);
    return saved + noted > 0;
}

/* ------------------------------- Definition ------------------------------- */

/** Gives a customer products that they don't have. Whether they have one now is what counts: after a transfer they don't. */
export async function addProducts(
    context: ActionContext,
    { product_codes, purchase_id, transferable, reason }: { product_codes: string[], purchase_id: string, transferable: boolean, reason: string },
): Promise<ActionProblem | ActionResult> {
    const { customer, staff, staff_member } = context;

    const existing = await prisma.products.count({ where: { code: { in: product_codes } } });
    if (existing !== product_codes.length) return 'gone';
    if (await prisma.transactions.count({ where: { UserId: customer.id, productCode: { in: product_codes } } }) > 0) return 'owned';
    if (purchase_id && await isPurchaseUsed(purchase_id)) return 'used';

    await prisma.$transaction([
        prisma.transactions.createMany({
            data: product_codes.map((product_code) => ({
                UserId: customer.id,
                transactionType: 'system' as const,
                transactionAmount: '0',
                productCode: product_code,
                purchaseId: `SYSTEM_MANUAL_${staff_member.id}_${randomUUID()}`,
                oneTimeTransferUsed: !transferable,
            })),
        }),
        prisma.notes.create({
            data: {
                note: `[SYSTEM]: Added ${product_codes.join(', ')}. Reason: ${reason}${purchase_id ? ` ${purchaseMark(purchase_id)}` : ''}`,
                notedUserId: customer.id,
                staffUserId: staff.id,
            },
        }),
    ]);

    const logged = await logStaffAction(context, {
        channel_id: config.logging_products_manager_channel_id,
        title: 'Inertia Lighting | Transactions Manager',
        color: CustomEmbed.Color.Green,
        description: `added ${product_codes.map((product_code) => `\`${product_code}\``).join(', ')} to ${Discord.userMention(customer.discordId)} (${customer.discordId}).`,
        fields: { Reason: reason, ...(purchase_id && { 'Purchase ID': purchase_id }) },
    });

    return { told: null, logged };
}

/** Takes one purchase away. When it was transferred, the earlier owner does not get it back. */
export async function removeProduct(
    context: ActionContext,
    { transaction_id, reason }: { transaction_id: string, reason: string },
): Promise<ActionProblem | ActionResult> {
    const { customer, staff } = context;

    const purchase = await prisma.transactions.findFirst({
        where: { id: transaction_id, UserId: customer.id },
        select: { productCode: true, purchaseId: true, transactionType: true, transactionAmount: true, oneTimeTransferUsed: true, createdAt: true },
    });
    if (!purchase) return 'gone';

    /* the purchase is gone after this, so the note keeps everything that is needed to put it back */
    const details = [
        `purchase ${purchase.purchaseId}`,
        `paid ${purchase.transactionAmount} with ${purchase.transactionType}`,
        `on ${purchase.createdAt.toISOString().slice(0, 10)}`,
        purchase.oneTimeTransferUsed ? 'transfer used' : 'transfer not used',
    ].join(', ');

    await prisma.$transaction([
        prisma.transfers.deleteMany({ where: { TransactionId: transaction_id } }),
        prisma.transactions.delete({ where: { id: transaction_id } }),
        prisma.notes.create({
            data: {
                note: `[SYSTEM]: Removed ${purchase.productCode}. Reason: ${reason} (${details})`,
                notedUserId: customer.id,
                staffUserId: staff.id,
            },
        }),
    ]);

    const logged = await logStaffAction(context, {
        channel_id: config.logging_products_manager_channel_id,
        title: 'Inertia Lighting | Transactions Manager',
        color: CustomEmbed.Color.Red,
        description: `removed \`${purchase.productCode}\` from ${Discord.userMention(customer.discordId)} (${customer.discordId}).`,
        fields: { Reason: reason, 'What it was': details },
    });

    return { told: null, logged };
}
