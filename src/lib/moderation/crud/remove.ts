/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { ellipseString } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'

/* -------------------------------- Functions ------------------------------- */

function moderationActionsEmbed(
    interaction: Discord.ChatInputCommandInteraction,
    description: string,
    color: number,
) {
    return CustomEmbed.from({
        color,
        author: {
            icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
            name: 'Inertia Lighting | Moderation Actions',
        },
        description,
    });
}

/**
 * Removes moderation actions from the database and writes what was removed to the logging channel.
 * Blacklists are never removed here, because `/blacklist` has its own rules for that.
 */
async function removeModerationActions(
    interaction: Discord.ChatInputCommandInteraction,
    filter: { id: string } | { punishedUser: { discordId: string } },
): Promise<void> {
    const found_moderation_actions = await prisma.punishments.findMany({
        where: filter,
        include: {
            punishedUser: true,
            staffUser: true,
        },
        omit: {
            id: false, // hidden by default, but needed to remove an action
        },
    });
    const moderation_actions = found_moderation_actions.filter(({ punishmentType }) => punishmentType !== 'blacklist');

    const blacklist_notice = moderation_actions.length < found_moderation_actions.length ? (
        '\nBlacklists are not removed by this command, use `/blacklist remove` for that.'
    ) : '';

    if (moderation_actions.length < 1) {
        await interaction.editReply({
            embeds: [
                moderationActionsEmbed(interaction, `No moderation actions were removed.${blacklist_notice}`, CustomEmbed.Color.Yellow),
            ],
        });

        return;
    }

    await prisma.punishments.deleteMany({
        where: {
            id: {
                in: moderation_actions.map(({ id }) => id),
            },
        },
    });

    const was_logged = await sendToLoggingChannel(interaction.client, config.logging_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Red,
        title: 'Moderation actions removed',
        description: ellipseString([
            `${interaction.user} removed ${moderation_actions.length} moderation action(s) of ${Discord.userMention(moderation_actions[0].punishedUser.discordId)}:`,
            ...moderation_actions.map((moderation_action) =>
                `- **${moderation_action.punishmentType}** by ${Discord.userMention(moderation_action.staffUser.discordId)}: ${ellipseString(Discord.escapeMarkdown(moderation_action.punishmentReason), 250)}`
            ),
        ].join('\n'), 4000),
    }));

    await interaction.editReply({
        embeds: [
            moderationActionsEmbed(interaction, [
                `Successfully removed ${moderation_actions.length} moderation action(s)!${blacklist_notice}`,
                ...(was_logged ? [] : ['The removal could not be written to the logging channel.']),
            ].join('\n'), CustomEmbed.Color.Green),
        ],
    });
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Removes a single moderation action.
 */
export async function removeModerationAction(
    interaction: Discord.ChatInputCommandInteraction,
): Promise<void> {
    await removeModerationActions(interaction, {
        id: interaction.options.getString('moderation_action_id', true),
    });
}

/**
 * Removes all moderation actions of a user.
 */
export async function purgeModerationActions(
    interaction: Discord.ChatInputCommandInteraction,
): Promise<void> {
    await removeModerationActions(interaction, {
        punishedUser: {
            discordId: interaction.options.getUser('user', true).id,
        },
    });
}
