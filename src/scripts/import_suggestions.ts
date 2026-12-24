// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// One-off import of the old suggestion channels into the suggestion tables.
//
//   pnpm run build
//   pnpm run import:suggestions -- <path to suggestions-tagged.json> [--discord] [--dry-run]
//
// --discord   also read the three channels from Discord (read only) to add each suggester's
//             Discord id, the exact wording and today's vote counts. Needs BOT_TOKEN.
// --dry-run   print what would be imported without touching the database.
//
// Safe to run more than once: suggestions already in the database are not duplicated,
// and topics that already exist keep whatever status they have.

import 'dotenv/config';

import fs from 'node:fs';

import { type APIMessage, REST, Routes } from 'discord.js';

import type { SuggestionCategory } from '@/lib/prisma/enums.js';
import {
    buildTopics,
    type DiscordSuggestionMessage,
    type LegacySuggestion,
    parseExport,
    readDiscordSuggestionMessage,
    untaggedSuggestionFromDiscord,
    withDiscordData,
} from '@/suggestions/legacy_import.js';

// ------------------------------------------------------------//

const CREATE_BATCH_SIZE = 500;

async function fetchSuggestionMessages(rest: REST, channel_id: string): Promise<DiscordSuggestionMessage[]> {
    const suggestion_messages: DiscordSuggestionMessage[] = [];
    let before: string | undefined;

    for (;;) {
        const query = new URLSearchParams({ limit: '100' });
        if (before) query.set('before', before);

        const messages = (await rest.get(Routes.channelMessages(channel_id), { query })) as APIMessage[];
        if (messages.length === 0) break;

        for (const message of messages) {
            const suggestion_message = readDiscordSuggestionMessage(message);
            if (suggestion_message) suggestion_messages.push(suggestion_message);
        }
        before = messages[messages.length - 1].id;
    }

    return suggestion_messages;
}

/**
 * Adds what Discord knows to the exported suggestions, and picks up any suggestion embed the export missed.
 */
async function addDiscordData(suggestions: LegacySuggestion[]): Promise<LegacySuggestion[]> {
    const bot_token = `${process.env.BOT_TOKEN ?? ''}`;
    if (bot_token.length < 1) throw new Error('Environment variable: BOT_TOKEN; is not set correctly.');
    const rest = new REST().setToken(bot_token);

    const category_by_channel_id = new Map<string, SuggestionCategory>();
    for (const suggestion of suggestions) category_by_channel_id.set(suggestion.channelId, suggestion.category);

    const discord_messages = new Map<string, DiscordSuggestionMessage>();
    for (const channel_id of category_by_channel_id.keys()) {
        const channel_messages = await fetchSuggestionMessages(rest, channel_id);
        console.log(`Read ${channel_messages.length} suggestion embeds from channel ${channel_id}`);
        for (const message of channel_messages) discord_messages.set(message.messageId, message);
    }

    let matched = 0;
    const merged = suggestions.map((suggestion) => {
        const discord_message = discord_messages.get(suggestion.messageId);
        if (!discord_message) return suggestion;

        matched += 1;
        discord_messages.delete(suggestion.messageId);
        return withDiscordData(suggestion, discord_message);
    });

    let untagged = 0;
    for (const discord_message of discord_messages.values()) {
        const category = category_by_channel_id.get(discord_message.channelId);
        const suggestion = category ? untaggedSuggestionFromDiscord(discord_message, category) : null;
        if (!suggestion) continue;

        untagged += 1;
        merged.push(suggestion);
    }

    console.log(`Matched ${matched} of ${suggestions.length} exported suggestions to their Discord message`);
    console.log(`Found ${untagged} suggestion embeds on Discord that are not in the export (imported without tags)`);

    return merged;
}

async function writeToDatabase(suggestions: LegacySuggestion[], update_existing_from_discord: boolean): Promise<void> {
    /* loaded here so that a dry run does not need a database */
    const { default: prisma } = await import('@/lib/prisma_client.js');

    try {
        /* topics */
        const topics = buildTopics(suggestions);
        const existing_topics = await prisma.suggestionTopics.findMany({ select: { title: true } });
        const existing_topic_titles = new Set(existing_topics.map((topic) => topic.title));
        const new_topics = topics.filter((topic) => !existing_topic_titles.has(topic.title));

        await prisma.suggestionTopics.createMany({ data: new_topics });

        const all_topics = await prisma.suggestionTopics.findMany({ select: { id: true, title: true } });
        const topic_id_by_title = new Map(all_topics.map((topic) => [topic.title, topic.id]));

        /* suggestions */
        const existing_suggestions = await prisma.suggestions.findMany({
            where: { messageId: { not: null } },
            select: { messageId: true },
        });
        const existing_message_ids = new Set(existing_suggestions.map((suggestion) => suggestion.messageId));

        const new_suggestions = suggestions.filter((suggestion) => !existing_message_ids.has(suggestion.messageId));
        const known_suggestions = suggestions.filter((suggestion) => existing_message_ids.has(suggestion.messageId));

        for (let start = 0; start < new_suggestions.length; start += CREATE_BATCH_SIZE) {
            const batch = new_suggestions.slice(start, start + CREATE_BATCH_SIZE);
            await prisma.suggestions.createMany({
                data: batch.map(({ topicTitle, legacyComments, ...suggestion }) => ({
                    ...suggestion,
                    topicId: topicTitle === null ? null : (topic_id_by_title.get(topicTitle) ?? null),
                    ...(legacyComments.length > 0 ? { legacyComments } : {}),
                })),
            });
        }

        /* on a repeat run, only refresh what Discord told us; tags and topics may have been edited since */
        let refreshed = 0;
        if (update_existing_from_discord) {
            for (const suggestion of known_suggestions) {
                await prisma.suggestions.update({
                    where: { messageId: suggestion.messageId },
                    data: {
                        content: suggestion.content,
                        authorDiscordId: suggestion.authorDiscordId,
                        legacyUpvotes: suggestion.legacyUpvotes,
                        legacyDownvotes: suggestion.legacyDownvotes,
                    },
                });
                refreshed += 1;
            }
        }

        console.log(`Topics: ${new_topics.length} created, ${topics.length - new_topics.length} already existed`);
        console.log(
            `Suggestions: ${new_suggestions.length} created, ${known_suggestions.length} already existed` +
                (update_existing_from_discord ? ` (${refreshed} refreshed from Discord)` : ''),
        );
    } finally {
        await prisma.$disconnect();
    }
}

function printSummary(suggestions: LegacySuggestion[]): void {
    const topics = buildTopics(suggestions);
    const count = (predicate: (suggestion: LegacySuggestion) => boolean) => suggestions.filter(predicate).length;

    console.log(`Suggestions read: ${suggestions.length}`);
    console.log(`  sorted into a topic: ${count((suggestion) => suggestion.topicTitle !== null)}`);
    console.log(`  without a topic: ${count((suggestion) => suggestion.topicTitle === null)}`);
    console.log(`  with a Discord id for the suggester: ${count((suggestion) => suggestion.authorDiscordId !== null)}`);
    console.log(`  with vote counts: ${count((suggestion) => suggestion.legacyUpvotes !== null)}`);
    console.log(`Topics: ${topics.length}`);
    for (const status of ['open', 'planned', 'implemented', 'declined']) {
        console.log(`  ${status}: ${topics.filter((topic) => topic.status === status).length}`);
    }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const export_path = args.find((arg) => !arg.startsWith('--'));
    const use_discord = args.includes('--discord');
    const dry_run = args.includes('--dry-run');

    if (!export_path) {
        throw new Error('Usage: import_suggestions <path to suggestions-tagged.json> [--discord] [--dry-run]');
    }

    let suggestions = parseExport(JSON.parse(fs.readFileSync(export_path, 'utf8')));
    if (use_discord) suggestions = await addDiscordData(suggestions);

    printSummary(suggestions);

    if (dry_run) {
        console.log('Dry run: nothing was written to the database.');
        return;
    }

    await writeToDatabase(suggestions, use_discord);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
