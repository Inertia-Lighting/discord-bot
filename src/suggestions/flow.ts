// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// What happens when a member makes a suggestion or votes on one.
// The interaction files under custom_interactions only hand over to the functions exported here.

import * as Discord from 'discord.js';

import { SuggestionCategory, SuggestionVoteType } from '@/lib/prisma/enums.js';
import {
    additionalSuggestionMessage,
    BLACKLISTED_TEXT,
    duplicateCheckMessage,
    intakePanelMessage,
    MANAGED_TAG_NAMES,
    MATCH_CHOICE_NEW,
    MODAL_CATEGORY_FIELD,
    MODAL_DETAILS_FIELD,
    MODAL_TITLE_FIELD,
    suggestionModal,
    TITLE_MAX_LENGTH,
    topicMessage,
    topicTagNames,
    topicThreadName,
    voteButtons,
} from '@/suggestions/messages.js';
import {
    createPendingSuggestion,
    findBlacklistEntry,
    findLastPlacedSuggestionTime,
    findOldestSuggestion,
    findOrCreateTopic,
    findPendingSuggestion,
    findSimilarTopicIds,
    findTopicIdByThread,
    getTopicSummaries,
    getTopicSummary,
    placeSuggestionInTopic,
    setSuggestionMessage,
    setTopicThread,
    setUpvote,
    type StoredSuggestion,
    toggleVote,
    type TopicSummary,
} from '@/suggestions/repository.js';
import { announceIfTopContender } from '@/suggestions/top_contenders.js';
import config from '@/utilities/bot_config.js';

// ------------------------------------------------------------//

/** how long a member waits after a suggestion of theirs is posted before sending another */
const SUGGESTION_COOLDOWN_MS = 5 * 60_000;

/** how many existing topics the duplicate check offers; a row of buttons holds five, one is "Mine is different" */
const MAX_DUPLICATE_MATCHES = 4;

const UNKNOWN_CHANNEL_ERROR_CODE = 10003;

// ------------------------------------------------------------//
//                         Forum posts                         //
// ------------------------------------------------------------//

async function fetchForum(client: Discord.Client<true>): Promise<Discord.ForumChannel> {
    if (!config.suggestions_forum_channel_id) throw new Error('bot_config: suggestions_forum_channel_id is not set');

    const channel = await client.channels.fetch(config.suggestions_forum_channel_id);
    if (channel?.type !== Discord.ChannelType.GuildForum) {
        throw new Error('bot_config: suggestions_forum_channel_id is not a forum channel');
    }
    return channel;
}

/**
 * Returns the forum post for a thread id, or null when the post has been deleted.
 */
export async function fetchThread(
    client: Discord.Client<true>,
    thread_id: string,
): Promise<Discord.AnyThreadChannel | null> {
    try {
        const channel = await client.channels.fetch(thread_id);
        return channel?.isThread() ? channel : null;
    } catch (error) {
        if (error instanceof Discord.DiscordAPIError && error.code === UNKNOWN_CHANNEL_ERROR_CODE) return null;
        throw error;
    }
}

async function createTopicThread(client: Discord.Client<true>, topic: TopicSummary): Promise<Discord.AnyThreadChannel> {
    const forum = await fetchForum(client);

    const wanted_tag_names = topicTagNames(topic).map((name) => name.toLowerCase());
    const applied_tags = forum.availableTags
        .filter((tag) => wanted_tag_names.includes(tag.name.toLowerCase()))
        .map((tag) => tag.id);

    const thread = await forum.threads.create({
        name: topicThreadName(topic),
        message: topicMessage(topic, await findOldestSuggestion(topic.id)),
        appliedTags: applied_tags,
    });
    await setTopicThread(topic.id, thread.id);

    return thread;
}

/* topics whose forum post is being created right now, so two members cannot create it twice */
const threads_being_created = new Map<string, Promise<Discord.AnyThreadChannel>>();

/**
 * Returns the forum post of a topic, creating it when the topic does not have one yet.
 * Topics imported from the old channels only get a post the first time somebody asks for them again.
 */
async function openTopicThread(
    client: Discord.Client<true>,
    topic: TopicSummary,
): Promise<{ thread: Discord.AnyThreadChannel; created: boolean }> {
    if (topic.forumThreadId) {
        const thread = await fetchThread(client, topic.forumThreadId);
        if (thread) {
            if (thread.archived) await thread.setArchived(false);
            return { thread, created: false };
        }
    }

    const being_created = threads_being_created.get(topic.id);
    if (being_created) return { thread: await being_created, created: false };

    const creation = createTopicThread(client, topic).finally(() => threads_being_created.delete(topic.id));
    threads_being_created.set(topic.id, creation);
    return { thread: await creation, created: true };
}

/**
 * Brings the first message of a topic's forum post up to date with its totals and status.
 */
export async function refreshTopicMessage(thread: Discord.AnyThreadChannel, topic_id: string): Promise<void> {
    const topic = await getTopicSummary(topic_id);
    const starter_message = await thread.fetchStarterMessage();
    if (!topic || !starter_message) return;

    await starter_message.edit(topicMessage(topic, await findOldestSuggestion(topic_id)));
}

/**
 * Sets the category and status tags of a topic's forum post, keeping any tag staff added by hand.
 */
export async function refreshTopicTags(thread: Discord.AnyThreadChannel, topic_id: string): Promise<void> {
    const topic = await getTopicSummary(topic_id);
    const forum = thread.parent;
    if (!topic || forum?.type !== Discord.ChannelType.GuildForum) return;

    const managed_tag_names = MANAGED_TAG_NAMES.map((name) => name.toLowerCase());
    const wanted_tag_names = topicTagNames(topic).map((name) => name.toLowerCase());

    const hand_added_tags = thread.appliedTags.filter((tag_id) => {
        const tag = forum.availableTags.find((available_tag) => available_tag.id === tag_id);
        return tag !== undefined && !managed_tag_names.includes(tag.name.toLowerCase());
    });
    const wanted_tags = forum.availableTags
        .filter((tag) => wanted_tag_names.includes(tag.name.toLowerCase()))
        .map((tag) => tag.id);

    /* a forum post can carry five tags at most */
    await thread.setAppliedTags([...wanted_tags, ...hand_added_tags].slice(0, 5));
}

/**
 * Announcing a top contender is a side effect of a vote or a suggestion; it must never make those fail.
 */
async function announceTopContenderQuietly(client: Discord.Client<true>, topic_id: string): Promise<void> {
    await announceIfTopContender(client, topic_id).catch((error: unknown) => {
        console.trace('Suggestions: could not announce a top contender', error);
    });
}

// ------------------------------------------------------------//
//                     Making a suggestion                     //
// ------------------------------------------------------------//

/**
 * Puts a saved suggestion into a topic, gives the member's vote to that topic and shows it in the forum.
 * With no topic chosen, the suggestion starts a new topic.
 */
async function placeSuggestion(
    interaction: Discord.ModalSubmitInteraction<'cached'> | Discord.ButtonInteraction<'cached'>,
    suggestion: StoredSuggestion,
    chosen_topic_id: string | null,
): Promise<void> {
    const new_topic_title = (suggestion.summary ?? suggestion.content).slice(0, TITLE_MAX_LENGTH);
    const topic_id = chosen_topic_id ?? (await findOrCreateTopic(new_topic_title, suggestion.category));

    const topic_before = await getTopicSummary(topic_id);
    const placed = topic_before !== null && (await placeSuggestionInTopic(suggestion.id, topic_id));
    if (!placed) {
        await interaction.editReply({
            content: 'This suggestion has already been dealt with.',
            embeds: [],
            components: [],
        });
        return;
    }
    await setUpvote(topic_id, interaction.user.id);

    /* read again so that the forum post is created with this suggestion and vote counted */
    const topic = (await getTopicSummary(topic_id)) ?? topic_before;
    const { thread, created } = await openTopicThread(interaction.client, topic);

    const first_suggestion = await findOldestSuggestion(topic_id);
    const started_the_post = created && first_suggestion?.id === suggestion.id;

    if (started_the_post) {
        /* in a forum, the first message of a post has the same id as the post */
        await setSuggestionMessage(suggestion.id, thread.id, thread.id);
    } else {
        const message = await thread.send(additionalSuggestionMessage(suggestion));
        await setSuggestionMessage(suggestion.id, thread.id, message.id);
        if (!created) await refreshTopicMessage(thread, topic_id);
    }

    await interaction.editReply({
        content: started_the_post
            ? `Your suggestion has been posted: ${Discord.channelMention(thread.id)}`
            : `Your vote and your wording have been added to ${Discord.channelMention(thread.id)}`,
        embeds: [],
        components: [],
    });

    await announceTopContenderQuietly(interaction.client, topic_id);
}

/**
 * The member pressed "Make a suggestion".
 */
export async function openSuggestionForm(interaction: Discord.ButtonInteraction<'cached'>): Promise<void> {
    if (await findBlacklistEntry(interaction.user.id)) {
        await interaction.reply({ flags: ['Ephemeral'], content: BLACKLISTED_TEXT });
        return;
    }

    await interaction.showModal(suggestionModal());
}

/**
 * The member sent the suggestion form.
 */
export async function handleSuggestionSubmitted(interaction: Discord.ModalSubmitInteraction<'cached'>): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    /* checked again because the member may have been blacklisted while the form was open */
    if (await findBlacklistEntry(interaction.user.id)) {
        await interaction.editReply({ content: BLACKLISTED_TEXT });
        return;
    }

    const last_suggestion_time = await findLastPlacedSuggestionTime(interaction.user.id);
    const next_allowed_time = (last_suggestion_time?.getTime() ?? 0) + SUGGESTION_COOLDOWN_MS;
    if (next_allowed_time > Date.now()) {
        const next_allowed = Discord.time(Math.ceil(next_allowed_time / 1000), Discord.TimestampStyles.RelativeTime);
        await interaction.editReply({ content: `You can send your next suggestion ${next_allowed}.` });
        return;
    }

    const category = interaction.fields.getStringSelectValues(MODAL_CATEGORY_FIELD).at(0);
    const title = interaction.fields.getTextInputValue(MODAL_TITLE_FIELD).replace(/\s+/g, ' ').trim();
    const details = interaction.fields.getTextInputValue(MODAL_DETAILS_FIELD).trim();

    const is_category = (value: string | undefined): value is SuggestionCategory =>
        Object.values<string | undefined>(SuggestionCategory).includes(value);
    if (!is_category(category) || title.length === 0) {
        await interaction.editReply({ content: 'Please pick a category and describe your suggestion.' });
        return;
    }

    const suggestion = await createPendingSuggestion({
        authorDiscordId: interaction.user.id,
        authorUsername: interaction.user.username,
        category,
        title,
        details,
    });

    let matches: TopicSummary[] = [];
    try {
        matches = await getTopicSummaries(await findSimilarTopicIds(title, details, MAX_DUPLICATE_MATCHES));
    } catch (error) {
        /* a suggestion is worth more than the duplicate check: post it anyway, but make the failure loud */
        console.trace('Suggestions: the duplicate search failed, posting without it', error);
    }

    if (matches.length === 0) {
        await placeSuggestion(interaction, suggestion, null);
        return;
    }

    await interaction.editReply(duplicateCheckMessage(suggestion, matches));
}

/**
 * The member answered the duplicate check. The button's custom id is "<identifier>:<suggestion id>:<topic id or new>".
 */
export async function handleDuplicateCheckAnswered(interaction: Discord.ButtonInteraction<'cached'>): Promise<void> {
    const [, suggestion_id, choice] = interaction.customId.split(':');

    await interaction.deferUpdate();

    if (await findBlacklistEntry(interaction.user.id)) {
        await interaction.editReply({ content: BLACKLISTED_TEXT, embeds: [], components: [] });
        return;
    }

    const suggestion = suggestion_id ? await findPendingSuggestion(suggestion_id, interaction.user.id) : null;
    if (!suggestion || !choice) {
        await interaction.editReply({
            content: 'This suggestion has already been dealt with.',
            embeds: [],
            components: [],
        });
        return;
    }

    await placeSuggestion(interaction, suggestion, choice === MATCH_CHOICE_NEW ? null : choice);
}

// ------------------------------------------------------------//
//                            Voting                           //
// ------------------------------------------------------------//

/**
 * A member pressed a vote button on a forum post. The button's custom id is "<identifier>:up" or "<identifier>:down".
 */
export async function handleVote(interaction: Discord.ButtonInteraction<'cached'>): Promise<void> {
    const direction = interaction.customId.split(':').at(1);
    const vote = Object.values<string | undefined>(SuggestionVoteType).includes(direction)
        ? (direction as SuggestionVoteType)
        : null;

    const topic_id = await findTopicIdByThread(interaction.channelId);
    if (!topic_id || !vote) {
        await interaction.reply({ flags: ['Ephemeral'], content: 'This suggestion can no longer be voted on.' });
        return;
    }

    await toggleVote(topic_id, interaction.user.id, vote);

    const topic = await getTopicSummary(topic_id);
    if (!topic) return;

    await interaction.update({ components: voteButtons(topic) });

    await announceTopContenderQuietly(interaction.client, topic_id);
}

// ------------------------------------------------------------//
//                          The panel                          //
// ------------------------------------------------------------//

/**
 * Posts the "Make a suggestion" button in the intake channel.
 */
export async function postIntakePanel(client: Discord.Client<true>): Promise<Discord.Message> {
    if (!config.suggestions_intake_channel_id) throw new Error('bot_config: suggestions_intake_channel_id is not set');

    const channel = await client.channels.fetch(config.suggestions_intake_channel_id);
    if (!channel?.isSendable()) throw new Error('bot_config: suggestions_intake_channel_id cannot be posted in');

    return channel.send(intakePanelMessage());
}
