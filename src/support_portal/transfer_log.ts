/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import config from '@/utilities/bot_config.js'
import { ellipseString } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'

/* ---------------------------------- Types --------------------------------- */

type LoggedTransfer = {
    staff_id: string;
    from_id: string;
    to_id: string;
    product_code: string;
    reason: string;
};

/* ------------------------------- Definition ------------------------------- */

export function parseTransfer(body: Buffer): LoggedTransfer | null {
    let data;
    try {
        data = JSON.parse(body.toString('utf8'));
    } catch {
        return null;
    }

    const transfer: LoggedTransfer = {
        staff_id: `${data?.staff_id ?? ''}`,
        from_id: `${data?.from_id ?? ''}`,
        to_id: `${data?.to_id ?? ''}`,
        product_code: `${data?.product_code ?? ''}`.replaceAll('`', '').trim().slice(0, 100),
        reason: `${data?.reason ?? ''}`,
    };
    if (![transfer.staff_id, transfer.from_id, transfer.to_id].every((id) => /^\d{17,20}$/.test(id))) return null;
    if (!transfer.product_code) return null;

    return transfer;
}

/** Writes a product transfer that staff made outside of Discord in the logging channel. */
export async function logTransfer(client: Discord.Client<true>, transfer: LoggedTransfer): Promise<boolean> {
    return await sendToLoggingChannel(client, config.logging_products_manager_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Yellow,
        title: 'Inertia Lighting | Transactions Manager',
        description: [
            `<@${transfer.staff_id}> transferred a product from <@${transfer.from_id}> (${transfer.from_id}) to <@${transfer.to_id}> (${transfer.to_id}):`,
            `\`${transfer.product_code}\``,
        ].join('\n'),
        fields: [
            {
                name: 'Reason',
                value: ellipseString(Discord.escapeMarkdown(transfer.reason), 1024) || 'No reason',
            },
        ],
    }));
}
