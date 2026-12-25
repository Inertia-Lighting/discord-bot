// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// Every database read and write for suggestions lives in this file.

import { type SuggestionCategory, type SuggestionStatus, SuggestionVoteType } from '@/lib/prisma/enums.js';
import prisma from '@/lib/prisma_client.js';
import { sameThingPattern } from '@/suggestions/vocabulary.js';

// ------------------------------------------------------------//

export interface TopicSummary {
    id: string;
    title: string;
    category: SuggestionCategory;
    status: SuggestionStatus;
    product: string | null;
    forumThreadId: string | null;
    /** whether it has already been announced in the top contenders channel */
    promoted: boolean;
    /** votes cast with the buttons plus the reaction counts carried over from the old channels */
    upvotes: number;
    downvotes: number;
    timesAsked: number;
}

export interface StoredSuggestion {
    id: string;
    content: string;
    summary: string | null;
    category: SuggestionCategory;
    authorDiscordId: string | null;
    authorUsername: string;
    topicId: string | null;
}

const stored_suggestion_fields = {
    id: true,
    content: true,
    summary: true,
    category: true,
    authorDiscordId: true,
    authorUsername: true,
    topicId: true,
} as const;

// ------------------------------------------------------------//
//                            Topics                           //
// ------------------------------------------------------------//

/**
 * Returns the topics in the order their ids were given. Ids that do not exist are left out.
 */
export async function getTopicSummaries(topic_ids: string[]): Promise<TopicSummary[]> {
    if (topic_ids.length === 0) return [];

    const [topics, suggestion_totals, vote_totals] = await Promise.all([
        prisma.suggestionTopics.findMany({ where: { id: { in: topic_ids } } }),
        prisma.suggestions.groupBy({
            by: ['topicId'],
            where: { topicId: { in: topic_ids } },
            _count: { _all: true },
            _sum: { legacyUpvotes: true, legacyDownvotes: true },
        }),
        prisma.suggestionVotes.groupBy({
            by: ['topicId', 'vote'],
            where: { topicId: { in: topic_ids } },
            _count: { _all: true },
        }),
    ]);

    const summaries = new Map<string, TopicSummary>();
    for (const topic of topics) {
        summaries.set(topic.id, {
            id: topic.id,
            title: topic.title,
            category: topic.category,
            status: topic.status,
            product: topic.product,
            forumThreadId: topic.forumThreadId,
            promoted: topic.promotedAt !== null,
            upvotes: 0,
            downvotes: 0,
            timesAsked: 0,
        });
    }

    for (const totals of suggestion_totals) {
        const summary = totals.topicId ? summaries.get(totals.topicId) : undefined;
        if (!summary) continue;
        summary.timesAsked = totals._count._all;
        summary.upvotes += totals._sum.legacyUpvotes ?? 0;
        summary.downvotes += totals._sum.legacyDownvotes ?? 0;
    }

    for (const totals of vote_totals) {
        const summary = summaries.get(totals.topicId);
        if (!summary) continue;
        if (totals.vote === SuggestionVoteType.up) summary.upvotes += totals._count._all;
        else summary.downvotes += totals._count._all;
    }

    return topic_ids.map((topic_id) => summaries.get(topic_id)).filter((summary) => summary !== undefined);
}

export async function getTopicSummary(topic_id: string): Promise<TopicSummary | null> {
    const [summary] = await getTopicSummaries([topic_id]);
    return summary ?? null;
}

export async function findTopicIdByThread(thread_id: string): Promise<string | null> {
    const topic = await prisma.suggestionTopics.findUnique({
        where: { forumThreadId: thread_id },
        select: { id: true },
    });
    return topic?.id ?? null;
}

/**
 * Returns the id of the topic with this exact title, creating the topic when there is none.
 */
export async function findOrCreateTopic(title: string, category: SuggestionCategory): Promise<string> {
    const topic = await prisma.suggestionTopics.upsert({
        where: { title },
        create: { title, category },
        update: {},
        select: { id: true },
    });
    return topic.id;
}

export async function setTopicThread(topic_id: string, thread_id: string): Promise<void> {
    await prisma.suggestionTopics.update({ where: { id: topic_id }, data: { forumThreadId: thread_id } });
}

export async function setTopicStatus(topic_id: string, status: SuggestionStatus): Promise<void> {
    await prisma.suggestionTopics.update({ where: { id: topic_id }, data: { status } });
}

/**
 * Marks a topic as announced in the top contenders channel.
 * Returns false when it already was, so that two votes arriving together cannot announce it twice.
 */
export async function claimTopContenderAnnouncement(topic_id: string): Promise<boolean> {
    const result = await prisma.suggestionTopics.updateMany({
        where: { id: topic_id, promotedAt: null },
        data: { promotedAt: new Date() },
    });
    return result.count === 1;
}

export async function releaseTopContenderAnnouncement(topic_id: string): Promise<void> {
    await prisma.suggestionTopics.update({ where: { id: topic_id }, data: { promotedAt: null } });
}

/**
 * Moves every suggestion and vote of one topic into another, then removes the emptied topic.
 * A member who voted on both keeps the vote they gave the surviving topic.
 * Returns how many suggestions were moved.
 */
export async function mergeTopics(source_topic_id: string, target_topic_id: string): Promise<number> {
    return prisma.$transaction(async (transaction) => {
        const moved_suggestions = await transaction.suggestions.updateMany({
            where: { topicId: source_topic_id },
            data: { topicId: target_topic_id },
        });

        const target_votes = await transaction.suggestionVotes.findMany({
            where: { topicId: target_topic_id },
            select: { discordId: true },
        });
        await transaction.suggestionVotes.updateMany({
            where: { topicId: source_topic_id, discordId: { notIn: target_votes.map((vote) => vote.discordId) } },
            data: { topicId: target_topic_id },
        });

        /* the votes that were not moved go with the topic */
        await transaction.suggestionTopics.delete({ where: { id: source_topic_id } });

        return moved_suggestions.count;
    });
}

/**
 * Finds the existing topics most likely to be the same request as a new suggestion, best match first.
 *
 * Three rankings are combined, because each one finds matches the others miss:
 * - spelling similarity (pg_trgm) against topic titles and how earlier suggestions were worded
 * - word search (stemmed, any word) over the same text
 * - topics about the same thing under another name, see vocabulary.ts; the more its suggestions mention it, the higher
 * Measured on 300 real suggestions, the right topic was in the first 3 results for 75% and the first 5 for 81%.
 */
export async function findSimilarTopicIds(title: string, details: string, limit: number): Promise<string[]> {
    const text = `${title}\n${details}`;
    const same_thing = sameThingPattern(text);

    const rows = await prisma.$queryRaw<{ id: string }[]>`
        WITH spelling AS (
            SELECT topic._id AS id,
                GREATEST(
                    public.similarity(topic.title, ${title}),
                    public.word_similarity(topic.title, ${text}),
                    COALESCE((
                        SELECT max(GREATEST(
                            public.similarity(suggestion.summary, ${title}),
                            public.word_similarity(suggestion.summary, ${text}),
                            public.similarity(suggestion.content, ${text})
                        ))
                        FROM inertia_main."Suggestions" suggestion
                        WHERE suggestion."topicId" = topic._id
                    ), 0)
                ) AS score
            FROM inertia_main."SuggestionTopics" topic
        ),
        spelling_ranked AS (
            SELECT id, row_number() OVER (ORDER BY score DESC) AS position
            FROM spelling
            WHERE score >= 0.3
            ORDER BY score DESC
            LIMIT 10
        ),
        search AS (
            SELECT to_tsquery(
                'english',
                NULLIF(replace(plainto_tsquery('english', ${text})::text, '&', '|'), '')
            ) AS query
        ),
        words AS (
            SELECT suggestion."topicId" AS id,
                max(ts_rank_cd(document.vector, search.query, 32)) AS score
            FROM inertia_main."Suggestions" suggestion
            JOIN inertia_main."SuggestionTopics" topic ON topic._id = suggestion."topicId"
            CROSS JOIN search
            CROSS JOIN LATERAL (
                SELECT setweight(to_tsvector('english', topic.title), 'A')
                    || setweight(to_tsvector('english', COALESCE(suggestion.summary, '')), 'A')
                    || setweight(to_tsvector('english', suggestion.content), 'C') AS vector
            ) document
            WHERE document.vector @@ search.query
            GROUP BY suggestion."topicId"
        ),
        words_ranked AS (
            SELECT id, row_number() OVER (ORDER BY score DESC) AS position
            FROM words
            ORDER BY score DESC
            LIMIT 10
        ),
        mentions AS (
            SELECT suggestion."topicId" AS id,
                count(*) AS suggestions,
                count(*) FILTER (
                    WHERE lower(suggestion.content) ~ ${same_thing}::text
                        OR lower(COALESCE(suggestion.summary, '')) ~ ${same_thing}::text
                ) AS mentioning
            FROM inertia_main."Suggestions" suggestion
            WHERE suggestion."topicId" IS NOT NULL
            GROUP BY suggestion."topicId"
        ),
        same_thing_ranked AS (
            SELECT id, row_number() OVER (ORDER BY mentioning * mentioning::float / suggestions DESC) AS position
            FROM mentions
            WHERE mentioning > 0
            ORDER BY position
            LIMIT 10
        )
        SELECT id
        FROM (
            SELECT id, position FROM spelling_ranked
            UNION ALL
            SELECT id, position FROM words_ranked
            UNION ALL
            SELECT id, position FROM same_thing_ranked
        ) ranked
        GROUP BY id
        ORDER BY sum(1.0 / (20 + position)) DESC
        LIMIT ${limit}
    `;

    return rows.map((row) => row.id);
}

// ------------------------------------------------------------//
//                         Suggestions                         //
// ------------------------------------------------------------//

/**
 * Saves a suggestion as soon as it is submitted, before it has been matched to a topic,
 * so that it is kept even if the member never answers the duplicate check.
 */
export async function createPendingSuggestion(data: {
    authorDiscordId: string;
    authorUsername: string;
    category: SuggestionCategory;
    title: string;
    details: string;
}): Promise<StoredSuggestion> {
    return prisma.suggestions.create({
        data: {
            authorDiscordId: data.authorDiscordId,
            authorUsername: data.authorUsername,
            category: data.category,
            summary: data.title,
            content: data.details.length > 0 ? data.details : data.title,
        },
        select: stored_suggestion_fields,
    });
}

/**
 * A suggestion that this member submitted and that has not been placed in a topic yet.
 */
export async function findPendingSuggestion(
    suggestion_id: string,
    author_discord_id: string,
): Promise<StoredSuggestion | null> {
    return prisma.suggestions.findFirst({
        where: { id: suggestion_id, authorDiscordId: author_discord_id, topicId: null },
        select: stored_suggestion_fields,
    });
}

export async function findOldestSuggestion(topic_id: string): Promise<StoredSuggestion | null> {
    return prisma.suggestions.findFirst({
        where: { topicId: topic_id },
        orderBy: { createdAt: 'asc' },
        select: stored_suggestion_fields,
    });
}

/**
 * When this member last had a suggestion placed in a topic. Unanswered duplicate checks do not count.
 */
export async function findLastPlacedSuggestionTime(author_discord_id: string): Promise<Date | null> {
    const suggestion = await prisma.suggestions.findFirst({
        where: { authorDiscordId: author_discord_id, topicId: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
    });
    return suggestion?.createdAt ?? null;
}

/**
 * Puts a pending suggestion into a topic. Returns false when it had already been placed,
 * which happens if the member presses two buttons of the same duplicate check.
 */
export async function placeSuggestionInTopic(suggestion_id: string, topic_id: string): Promise<boolean> {
    const result = await prisma.suggestions.updateMany({
        where: { id: suggestion_id, topicId: null },
        data: { topicId: topic_id },
    });
    return result.count === 1;
}

export async function setSuggestionMessage(
    suggestion_id: string,
    channel_id: string,
    message_id: string,
): Promise<void> {
    await prisma.suggestions.update({
        where: { id: suggestion_id },
        data: { channelId: channel_id, messageId: message_id },
    });
}

// ------------------------------------------------------------//
//                            Votes                            //
// ------------------------------------------------------------//

/**
 * Pressing a vote button sets that vote; pressing the same one again takes it back.
 */
export async function toggleVote(topic_id: string, discord_id: string, vote: SuggestionVoteType): Promise<void> {
    const key = { topicId_discordId: { topicId: topic_id, discordId: discord_id } };

    const removed = await prisma.suggestionVotes.deleteMany({
        where: { topicId: topic_id, discordId: discord_id, vote },
    });
    if (removed.count > 0) return;

    await prisma.suggestionVotes.upsert({
        where: key,
        create: { topicId: topic_id, discordId: discord_id, vote },
        update: { vote },
    });
}

export async function setUpvote(topic_id: string, discord_id: string): Promise<void> {
    await prisma.suggestionVotes.upsert({
        where: { topicId_discordId: { topicId: topic_id, discordId: discord_id } },
        create: { topicId: topic_id, discordId: discord_id, vote: SuggestionVoteType.up },
        update: { vote: SuggestionVoteType.up },
    });
}

// ------------------------------------------------------------//
//                          Blacklist                          //
// ------------------------------------------------------------//

export interface BlacklistEntry {
    discordId: string;
    reason: string;
    staffDiscordId: string;
    createdAt: Date;
}

export async function findBlacklistEntry(discord_id: string): Promise<BlacklistEntry | null> {
    return prisma.suggestionBlacklist.findUnique({ where: { discordId: discord_id } });
}

/**
 * Returns false when the member was already blacklisted; the existing entry is kept as it is.
 */
export async function addBlacklistEntry(entry: Omit<BlacklistEntry, 'createdAt'>): Promise<boolean> {
    const result = await prisma.suggestionBlacklist.createMany({ data: [entry], skipDuplicates: true });
    return result.count === 1;
}

/**
 * Returns false when the member was not blacklisted.
 */
export async function removeBlacklistEntry(discord_id: string): Promise<boolean> {
    const result = await prisma.suggestionBlacklist.deleteMany({ where: { discordId: discord_id } });
    return result.count === 1;
}
