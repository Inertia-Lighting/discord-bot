/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'
import { fetchRobloxUser } from '@/utilities/roblox.js'

/* ------------------------------- Definition ------------------------------- */


export async function userProfileHandler(
    deferred_interaction: Discord.CommandInteraction | Discord.MessageComponentInteraction,
    discord_user_id: string,
) {
    const client = deferred_interaction.client;
    const db_user = await prisma.user.findFirst({
        where: {
            discordId: discord_user_id
        },
        select: {
            id: true,
            lumens: true,
            robloxId: true,
            discordId: true,
            transactions: true,
        }
    })
    if (!db_user) {
        await deferred_interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Profile System',
                    },
                    title: 'Unknown User',
                    description: [
                        'That user doesn\'t exist in our database!',
                    ].join('\n'),
                }),
            ],
        }).catch(console.warn);

        return;
    }


    const db_blacklist_data = await prisma.punishments.findFirst({
        where: {
            punishmentType: 'blacklist',
            punishedUserId: db_user.id,
        },
        omit: {
            id: true,
        }
    })

    const [user_products, roblox_user] = await Promise.all([
        prisma.products.findMany({
            where: {
                viewable: true,
                code: {
                    in: db_user.transactions.map((transaction) => transaction.productCode),
                },
            },
            orderBy: {
                name: 'asc',
            },
        }),
        fetchRobloxUser(db_user.robloxId).catch((error) => {
            console.trace(error);

            return undefined;
        }),
    ]);

    /* discord only allows 4096 characters in a description */
    const product_lines: string[] = [];
    let product_lines_length = 0;
    for (const user_product of user_products) {
        const product_line = `- ${user_product.name}`;
        if (product_lines_length + product_line.length > 3500) break;

        product_lines.push(product_line);
        product_lines_length += product_line.length + 1;
    }
    if (product_lines.length < user_products.length) {
        product_lines.push(`- and ${user_products.length - product_lines.length} more`);
    }

    await deferred_interaction.editReply({
        embeds: [
            ...(db_blacklist_data ? [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: [
                        '**User is blacklisted from using Inertia Lighting products!**',
                        '',
                        Discord.escapeMarkdown(db_blacklist_data.punishmentReason),
                    ].join('\n'),
                }),
            ] : []),
            CustomEmbed.from({
                author: {
                    icon_url: `${client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Profile System',
                },
                fields: [
                    {
                        name: 'Discord',
                        value: `${Discord.userMention(db_user.discordId)}`,
                    }, {
                        name: 'Roblox',
                        value: `[${roblox_user ? `@${roblox_user.name}` : db_user.robloxId}](https://roblox.com/users/${db_user.robloxId}/profile)${roblox_user ? ` (${Discord.escapeMarkdown(roblox_user.displayName)})` : ''}`,
                    },
                ],
                description: [
                    '**Product Licenses**',
                    ...(product_lines.length > 0 ? product_lines : ['n/a']),
                ].join('\n'),
            }),
        ],
    });
}
