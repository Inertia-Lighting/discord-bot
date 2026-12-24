// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import type { APIMessage } from 'discord.js';

import { SuggestionCategory, SuggestionStatus } from '@/lib/prisma/enums.js';

// ------------------------------------------------------------//
// Turns the tagged export of the old suggestion channels (suggestions-tagged.json)
// and the raw Discord messages into rows for the suggestion tables.
// Nothing in here talks to Discord or the database.
// ------------------------------------------------------------//

/* a type rather than an interface so that it can be stored in a Json column as is */
export type LegacyComment = {
    author: string;
    date: string;
    text: string;
};

export interface LegacySuggestion {
    messageId: string;
    channelId: string;
    category: SuggestionCategory;
    content: string;
    authorUsername: string;
    authorDiscordId: string | null;
    /** null when the post was tagged as not being a suggestion, or has not been tagged at all */
    topicTitle: string | null;
    type: string | null;
    product: string | null;
    theme: string | null;
    secondaryTheme: string | null;
    summary: string | null;
    legacyUpvotes: number | null;
    legacyDownvotes: number | null;
    legacyStatus: string | null;
    legacyComments: LegacyComment[];
    createdAt: Date;
}

export interface LegacyTopic {
    title: string;
    category: SuggestionCategory;
    status: SuggestionStatus;
    product: string | null;
    theme: string | null;
    createdAt: Date;
}

/** What a suggestion embed posted by the bot says about itself. */
export interface DiscordSuggestionMessage {
    messageId: string;
    channelId: string;
    authorDiscordId: string | null;
    authorUsername: string | null;
    content: string | null;
    upvotes: number | null;
    downvotes: number | null;
}

// ------------------------------------------------------------//

const NOT_A_SUGGESTION = 'not-a-suggestion';

const CATEGORY_BY_CHANNEL_NAME: Record<string, SuggestionCategory> = {
    '#product-suggestions': SuggestionCategory.product,
    '#service-suggestions': SuggestionCategory.service,
    '#other-suggestions': SuggestionCategory.other,
};

const STATUS_BY_LEGACY_STATUS: Record<string, SuggestionStatus> = {
    'planned-or-in-progress': SuggestionStatus.planned,
    'already-exists': SuggestionStatus.implemented,
    done: SuggestionStatus.implemented,
    declined: SuggestionStatus.declined,
};

const UPVOTE_EMOJI_NAMES = new Set(['approved', 'upvote', '⬆️', '⬆', '🔼', '👍']);
const DOWNVOTE_EMOJI_NAMES = new Set(['declined', 'downvote', '⬇️', '⬇', '🔽', '👎']);

const DISCORD_EPOCH = 1_420_070_400_000n;

// ------------------------------------------------------------//

export function snowflakeToDate(snowflake: string): Date {
    return new Date(Number((BigInt(snowflake) >> 22n) + DISCORD_EPOCH));
}

function requireString(record: Record<string, unknown>, key: string, record_label: string): string {
    const value = record[key];
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${record_label}: "${key}" must be a non-empty string`);
    }
    return value;
}

function optionalString(record: Record<string, unknown>, key: string): string | null {
    const value = record[key];
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * The export stores the reaction count as Discord displayed it, which includes the bot's own reaction.
 */
function exportedVoteCount(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null;
    return Math.max(value - 1, 0);
}

function parseComments(value: unknown): LegacyComment[] {
    if (!Array.isArray(value)) return [];

    const comments: LegacyComment[] = [];
    for (const comment of value) {
        if (typeof comment !== 'object' || comment === null) continue;
        const { a, d, t } = comment as Record<string, unknown>;
        if (typeof a !== 'string' || typeof d !== 'string' || typeof t !== 'string') continue;
        comments.push({ author: a, date: d, text: t });
    }
    return comments;
}

/**
 * Reads the contents of suggestions-tagged.json.
 * Throws on a record it cannot place, so a bad file never gets half imported.
 */
export function parseExport(raw: unknown): LegacySuggestion[] {
    if (!Array.isArray(raw)) throw new Error('The export must be a JSON array');

    const suggestions: LegacySuggestion[] = [];
    const seen_message_ids = new Set<string>();

    for (const [index, entry] of raw.entries()) {
        if (typeof entry !== 'object' || entry === null) throw new Error(`Record ${index}: must be an object`);
        const record = entry as Record<string, unknown>;
        const record_label = `Record ${index} (id ${String(record.id)})`;

        const url = requireString(record, 'url', record_label);
        const url_match = url.match(/\/channels\/\d+\/(\d+)\/(\d+)$/);
        if (!url_match) throw new Error(`${record_label}: "url" is not a Discord message link`);
        const [, channelId, messageId] = url_match;

        if (seen_message_ids.has(messageId)) throw new Error(`${record_label}: message ${messageId} appears twice`);
        seen_message_ids.add(messageId);

        const channel_name = requireString(record, 'ch', record_label);
        const category = CATEGORY_BY_CHANNEL_NAME[channel_name];
        if (!category) throw new Error(`${record_label}: unknown channel "${channel_name}"`);

        const type = optionalString(record, 'type');
        const is_suggestion = type !== NOT_A_SUGGESTION;
        const legacy_status = optionalString(record, 'status');

        suggestions.push({
            messageId,
            channelId,
            category,
            content: requireString(record, 'text', record_label),
            authorUsername: requireString(record, 'author', record_label),
            authorDiscordId: null,
            topicTitle: is_suggestion ? requireString(record, 'want', record_label) : null,
            type,
            product: optionalString(record, 'product'),
            theme: optionalString(record, 'theme'),
            secondaryTheme: optionalString(record, 'theme2'),
            summary: is_suggestion ? optionalString(record, 'ask') : null,
            legacyUpvotes: exportedVoteCount(record.up),
            legacyDownvotes: exportedVoteCount(record.down),
            legacyStatus: legacy_status === 'none' ? null : legacy_status,
            legacyComments: parseComments(record.comments),
            createdAt: snowflakeToDate(messageId),
        });
    }

    return suggestions;
}

// ------------------------------------------------------------//

function mostCommon<T>(values: T[]): T | null {
    const counts = new Map<T, number>();
    let winner: T | null = null;
    let winner_count = 0;

    for (const value of values) {
        const count = (counts.get(value) ?? 0) + 1;
        counts.set(value, count);
        if (count > winner_count) {
            winner = value;
            winner_count = count;
        }
    }
    return winner;
}

/**
 * Groups suggestions that ask for the same thing into one topic each.
 * A topic takes the category, product and theme most of its suggestions have,
 * and its status from the most recent suggestion that staff answered.
 */
export function buildTopics(suggestions: LegacySuggestion[]): LegacyTopic[] {
    const suggestions_by_title = new Map<string, LegacySuggestion[]>();
    for (const suggestion of suggestions) {
        if (suggestion.topicTitle === null) continue;
        const group = suggestions_by_title.get(suggestion.topicTitle) ?? [];
        group.push(suggestion);
        suggestions_by_title.set(suggestion.topicTitle, group);
    }

    const topics: LegacyTopic[] = [];
    for (const [title, group] of suggestions_by_title) {
        const oldest_first = [...group].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

        const latest_answered = oldest_first.findLast(
            (suggestion) => suggestion.legacyStatus !== null && suggestion.legacyStatus in STATUS_BY_LEGACY_STATUS,
        );

        topics.push({
            title,
            category: mostCommon(oldest_first.map((suggestion) => suggestion.category)) ?? oldest_first[0].category,
            status: latest_answered ? STATUS_BY_LEGACY_STATUS[latest_answered.legacyStatus!] : SuggestionStatus.open,
            product: mostCommon(oldest_first.map((suggestion) => suggestion.product)),
            theme: mostCommon(oldest_first.map((suggestion) => suggestion.theme)),
            createdAt: oldest_first[0].createdAt,
        });
    }

    return topics;
}

// ------------------------------------------------------------//

/**
 * Reads a suggestion embed the bot posted. The embed author line looks like "@username (discord id)".
 * Returns null for any message that is not one of those embeds.
 */
export function readDiscordSuggestionMessage(message: APIMessage): DiscordSuggestionMessage | null {
    if (!message.author.bot) return null;

    const embed = message.embeds[0];
    const author_line = embed?.author?.name;
    if (!embed || !author_line) return null;

    const author_match = author_line.match(/^@?(.*?)\s*\((\d{15,21})\)\s*$/);
    if (!author_match) return null;

    let upvotes: number | null = null;
    let downvotes: number | null = null;
    for (const reaction of message.reactions ?? []) {
        const emoji_name = reaction.emoji.name ?? '';
        const count_without_bot = Math.max(reaction.count - (reaction.me ? 1 : 0), 0);
        if (UPVOTE_EMOJI_NAMES.has(emoji_name)) upvotes = count_without_bot;
        if (DOWNVOTE_EMOJI_NAMES.has(emoji_name)) downvotes = count_without_bot;
    }

    return {
        messageId: message.id,
        channelId: message.channel_id,
        authorDiscordId: author_match[2],
        authorUsername: author_match[1] || null,
        content: embed.description?.trim() || null,
        upvotes,
        downvotes,
    };
}

/**
 * Fills in what only Discord knows: who posted it, the exact wording and today's vote counts.
 */
export function withDiscordData(suggestion: LegacySuggestion, discord: DiscordSuggestionMessage): LegacySuggestion {
    return {
        ...suggestion,
        authorDiscordId: discord.authorDiscordId ?? suggestion.authorDiscordId,
        content: discord.content ?? suggestion.content,
        legacyUpvotes: discord.upvotes ?? suggestion.legacyUpvotes,
        legacyDownvotes: discord.downvotes ?? suggestion.legacyDownvotes,
    };
}

/**
 * A suggestion embed found on Discord that the export does not mention. It has no tags and no topic yet.
 */
export function untaggedSuggestionFromDiscord(
    discord: DiscordSuggestionMessage,
    category: SuggestionCategory,
): LegacySuggestion | null {
    if (discord.content === null) return null;

    return {
        messageId: discord.messageId,
        channelId: discord.channelId,
        category,
        content: discord.content,
        authorUsername: discord.authorUsername ?? 'unknown',
        authorDiscordId: discord.authorDiscordId,
        topicTitle: null,
        type: null,
        product: null,
        theme: null,
        secondaryTheme: null,
        summary: null,
        legacyUpvotes: discord.upvotes,
        legacyDownvotes: discord.downvotes,
        legacyStatus: null,
        legacyComments: [],
        createdAt: snowflakeToDate(discord.messageId),
    };
}
