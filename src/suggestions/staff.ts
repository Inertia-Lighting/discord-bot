// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// What staff can do to a suggestion topic. Both commands are run inside the topic's forum post.

import * as Discord from 'discord.js';

import type { SuggestionStatus } from '@/lib/prisma/enums.js';
import { fetchThread, refreshTopicMessage, refreshTopicTags } from '@/suggestions/flow.js';
import { mergedAwayMessage, mergedInMessage, STATUS_LABELS, statusChangedMessage } from '@/suggestions/messages.js';
import { findTopicIdByThread, getTopicSummary, mergeTopics, setTopicStatus } from '@/suggestions/repository.js';
import { announceIfTopContender } from '@/suggestions/top_contenders.js';

// ------------------------------------------------------------//

const NOT_IN_A_SUGGESTION_POST = "Use this command inside a suggestion's forum post.";

/**
 * Sets the status of the topic whose forum post the command was used in.
 */
export async function changeTopicStatus(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    status: SuggestionStatus,
): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    const thread = interaction.channel;
    const topic_id = await findTopicIdByThread(interaction.channelId);
    if (!topic_id || !thread?.isThread()) {
        await interaction.editReply({ content: NOT_IN_A_SUGGESTION_POST });
        return;
    }

    await setTopicStatus(topic_id, status);

    await refreshTopicTags(thread, topic_id);
    await refreshTopicMessage(thread, topic_id);
    await thread.send(statusChangedMessage(status, interaction.user.id));

    await interaction.editReply({ content: `The status is now ${STATUS_LABELS[status]}.` });
}

/**
 * Combines the topic whose forum post the command was used in with the topic of another post.
 * The other post survives; this one is left in place with a note, then locked and closed.
 */
export async function mergeTopicIntoAnother(
    interaction: Discord.ChatInputCommandInteraction<'cached'>,
    target_thread_id: string,
): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    const source_thread = interaction.channel;
    const source_topic_id = await findTopicIdByThread(interaction.channelId);
    if (!source_topic_id || !source_thread?.isThread()) {
        await interaction.editReply({ content: NOT_IN_A_SUGGESTION_POST });
        return;
    }

    const target_topic_id = await findTopicIdByThread(target_thread_id);
    const target_thread = target_topic_id ? await fetchThread(interaction.client, target_thread_id) : null;
    if (!target_topic_id || !target_thread) {
        await interaction.editReply({ content: "The post you picked is not a suggestion's forum post." });
        return;
    }
    if (target_topic_id === source_topic_id) {
        await interaction.editReply({ content: 'Pick a different post to combine this one with.' });
        return;
    }

    const source_topic = await getTopicSummary(source_topic_id);
    if (!source_topic) {
        await interaction.editReply({ content: NOT_IN_A_SUGGESTION_POST });
        return;
    }

    const moved_suggestions = await mergeTopics(source_topic_id, target_topic_id);

    if (target_thread.archived) await target_thread.setArchived(false);
    await target_thread.send(mergedInMessage(source_topic.title, moved_suggestions));
    await refreshTopicMessage(target_thread, target_topic_id);

    await source_thread.send(mergedAwayMessage(target_thread.id));

    await interaction.editReply({
        content: `Combined into ${Discord.channelMention(target_thread.id)}: ${moved_suggestions} suggestion(s) moved.`,
    });

    /* closing comes last: nothing more can be posted in this post afterwards */
    await source_thread.setLocked(true);
    await source_thread.setArchived(true);

    await announceIfTopContender(interaction.client, target_topic_id).catch((error: unknown) => {
        console.trace('Suggestions: could not announce a top contender', error);
    });
}
