// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

import type * as Discord from 'discord.js';

import { SuggestionStatus } from '@/lib/prisma/enums.js';
import { topContenderMessage } from '@/suggestions/messages.js';
import {
    claimTopContenderAnnouncement,
    getTopicSummary,
    releaseTopContenderAnnouncement,
} from '@/suggestions/repository.js';
import config from '@/utilities/bot_config.js';

// ------------------------------------------------------------//

/**
 * Posts a topic in the top contenders channel the first time it has enough upvotes.
 * Each topic is announced once. Topics already marked as implemented are left out.
 * Returns whether the topic was announced by this call.
 */
export async function announceIfTopContender(client: Discord.Client<true>, topic_id: string): Promise<boolean> {
    if (!config.suggestions_top_contenders_channel_id) return false;

    const topic = await getTopicSummary(topic_id);
    if (!topic || topic.promoted) return false;
    if (topic.status === SuggestionStatus.implemented) return false;
    if (topic.upvotes < config.suggestions_top_contender_upvotes) return false;

    if (!(await claimTopContenderAnnouncement(topic_id))) return false;

    try {
        const channel = await client.channels.fetch(config.suggestions_top_contenders_channel_id);
        if (!channel?.isSendable()) {
            throw new Error('bot_config: suggestions_top_contenders_channel_id cannot be posted in');
        }
        await channel.send(topContenderMessage(topic));
    } catch (error) {
        /* give the spot back so that the next vote tries again */
        await releaseTopContenderAnnouncement(topic_id);
        throw error;
    }

    return true;
}
