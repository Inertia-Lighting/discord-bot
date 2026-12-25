// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// What staff can do with the suggestion blacklist. Members on it cannot make suggestions; they can still vote.

import * as Discord from 'discord.js';

import { addBlacklistEntry, findBlacklistEntry, removeBlacklistEntry } from '@/suggestions/repository.js';

// ------------------------------------------------------------//

/**
 * Staff can only change the blacklist for members ranked below them, and never for themselves,
 * so that a blacklisted staff member cannot simply take themselves off it.
 */
async function canChangeBlacklistFor(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    user: Discord.User,
): Promise<boolean> {
    if (user.id === interaction.user.id) return false;
    if (interaction.user.id === interaction.guild.ownerId) return true;
    if (user.id === interaction.guild.ownerId) return false;

    /* somebody who left the server has no rank here */
    const member = await interaction.guild.members.fetch(user.id).catch((error: unknown) => {
        if (error instanceof Discord.DiscordAPIError && error.code === Discord.RESTJSONErrorCodes.UnknownMember) return null;
        throw error;
    });
    if (!member) return true;

    return interaction.member.roles.highest.comparePositionTo(member.roles.highest) > 0;
}

const NOT_ALLOWED = "You can't change this for yourself or for someone with an equal or higher role.";

// ------------------------------------------------------------//

export async function addToSuggestionBlacklist(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    user: Discord.User,
    reason: string,
): Promise<void> {
    if (!(await canChangeBlacklistFor(interaction, user))) {
        await interaction.editReply({ content: NOT_ALLOWED });
        return;
    }

    const added = await addBlacklistEntry({ discordId: user.id, reason, staffDiscordId: interaction.user.id });
    await interaction.editReply({
        content: added
            ? `${Discord.userMention(user.id)} can no longer make suggestions.`
            : `${Discord.userMention(user.id)} is already blacklisted from making suggestions.`,
    });
}

export async function removeFromSuggestionBlacklist(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    user: Discord.User,
): Promise<void> {
    if (!(await canChangeBlacklistFor(interaction, user))) {
        await interaction.editReply({ content: NOT_ALLOWED });
        return;
    }

    const removed = await removeBlacklistEntry(user.id);
    await interaction.editReply({
        content: removed
            ? `${Discord.userMention(user.id)} can make suggestions again.`
            : `${Discord.userMention(user.id)} is not blacklisted from making suggestions.`,
    });
}

export async function lookUpSuggestionBlacklist(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    user: Discord.User,
): Promise<void> {
    const entry = await findBlacklistEntry(user.id);
    if (!entry) {
        await interaction.editReply({
            content: `${Discord.userMention(user.id)} is not blacklisted from making suggestions.`,
        });
        return;
    }

    await interaction.editReply({
        content: [
            `${Discord.userMention(user.id)} is blacklisted from making suggestions.`,
            `**By:** ${Discord.userMention(entry.staffDiscordId)} ${Discord.time(entry.createdAt, Discord.TimestampStyles.RelativeTime)}`,
            `**Reason:** ${Discord.escapeMarkdown(entry.reason)}`,
        ].join('\n'),
    });
}
