/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'
import moment from 'moment-timezone'

import { replyWithPages } from '@/common/handlers/index.js'
import { CustomEmbed } from '@/common/message.js'
import { ModerationActionLookupMode } from '@/lib/moderation/types.js'
import { Prisma } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import { chunkArray, ellipseString } from '@/utilities/index.js'

/* ------------------------------- Definition ------------------------------- */

export async function listModerationActions(
    interaction: Discord.ChatInputCommandInteraction,
    { lookup_mode, lookup_query }: {
        lookup_mode: ModerationActionLookupMode,
        lookup_query: string,
    },
): Promise<void> {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    /* fetch all moderation actions from the database */
    let db_moderation_actions_find_filter: Prisma.PunishmentsFindManyArgs;
    switch (lookup_mode) {
        case ModerationActionLookupMode.All: {
            db_moderation_actions_find_filter = {}; // empty filter

            break;
        }

        case ModerationActionLookupMode.DiscordUser: {
            db_moderation_actions_find_filter = {
                where: {
                    punishedUser: {
                        discordId: lookup_query
                    }
                }
            }

            break;
        }

        case ModerationActionLookupMode.StaffMember: {
            db_moderation_actions_find_filter = {
                where: {
                    staffUser: {
                        discordId: lookup_query
                    }
                }
            }

            break;
        }

        case ModerationActionLookupMode.Id: {
            db_moderation_actions_find_filter = {
                where: {
                    id: lookup_query
                }
            }

            break;
        }

        default: {
            throw new Error('Invalid lookup mode.');
        }
    }

    const punishments = await prisma.punishments.findMany({
        ...db_moderation_actions_find_filter,
        include: {
            punishedUser: true,
            staffUser: true
        },
        omit: {
            id: false // hidden by default, but needed to look up, update or remove an action
        }
    })

    /* check if the member has any records */
    if (punishments.length === 0) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | Moderation Actions',
                    },
                    description: 'I wasn\'t able to find any moderation actions.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    /* sort the moderation actions by epoch (newest -> oldest) */
    const sorted_moderation_actions = punishments.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    await replyWithPages(interaction, chunkArray(sorted_moderation_actions, 5).map((moderation_actions_chunk) =>
        CustomEmbed.from({
            author: {
                icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                name: 'Inertia Lighting | Moderation Actions',
            },
            description: moderation_actions_chunk.map(moderation_action =>
                [
                    `**Id** \`${moderation_action.id}\``,
                    `**Staff** ${Discord.userMention(moderation_action.staffUser.discordId)}`,
                    `**Member** ${Discord.userMention(moderation_action.punishedUser.discordId)}`,
                    `**Date** \`${moment(moderation_action.createdAt).tz(process.env.TZ ?? 'America/New_York').format('YYYY[-]MM[-]DD | hh:mm A | [GMT]ZZ')}\``,
                    `**Type** \`${moderation_action.punishmentType}\``,
                    '**Reason**',
                    '```',
                    `${ellipseString(Discord.escapeMarkdown(moderation_action.punishmentReason), 250)}`,
                    '```',
                ].join('\n')
            ).join('\n'),
        })
    ));
}
