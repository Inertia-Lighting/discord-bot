// ------------------------------------------------------------//
//    Copyright (c) Inertia Lighting, Some Rights Reserved    //
// ------------------------------------------------------------//

// Everything a member sees: the panel, the form, the duplicate check and the forum post.
// These functions only build messages; they never send anything or touch the database.

import * as Discord from 'discord.js';

import { CustomEmbed } from '@/common/message.js';
import { SuggestionCategory, SuggestionStatus } from '@/lib/prisma/enums.js';
import type { StoredSuggestion, TopicSummary } from '@/suggestions/repository.js';
import config from '@/utilities/bot_config.js';

// ------------------------------------------------------------//

/* custom ids; the part before ":" is the interaction identifier, the rest is data for its handler */
export const CREATE_BUTTON_ID = 'suggestion_create_button';
export const MODAL_ID = 'suggestion_modal';
export const MATCH_BUTTON_ID = 'suggestion_match_button';
export const VOTE_BUTTON_ID = 'suggestion_vote_button';

export const MODAL_CATEGORY_FIELD = 'category';
export const MODAL_TITLE_FIELD = 'title';
export const MODAL_DETAILS_FIELD = 'details';

export const MATCH_CHOICE_NEW = 'new';

export const TITLE_MAX_LENGTH = 90;
export const DETAILS_MAX_LENGTH = 1500;

/* what a member on the suggestion blacklist sees; the reason staff gave is not shown */
export const BLACKLISTED_TEXT =
    'You are not allowed to make suggestions. If you think this is a mistake, please contact support.';

const CATEGORY_LABELS: Record<SuggestionCategory, string> = {
    [SuggestionCategory.product]: 'Product',
    [SuggestionCategory.service]: 'Service',
    [SuggestionCategory.other]: 'Other',
};

export const STATUS_LABELS: Record<SuggestionStatus, string> = {
    [SuggestionStatus.open]: 'Open',
    [SuggestionStatus.planned]: 'Planned',
    [SuggestionStatus.implemented]: 'Implemented',
    [SuggestionStatus.declined]: 'Declined',
};

type MessageContents = Pick<Discord.BaseMessageOptions, 'content' | 'embeds' | 'components'>;

// ------------------------------------------------------------//

function capitalise(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function timesAskedText(times_asked: number): string {
    return times_asked === 1 ? 'Asked once' : `Asked ${times_asked} times`;
}

/**
 * The names of the forum tags a topic should carry. Tags the forum does not have are skipped.
 */
export function topicTagNames(topic: TopicSummary): string[] {
    return [CATEGORY_LABELS[topic.category], STATUS_LABELS[topic.status]];
}

/**
 * Every tag name the bot looks after. Other tags on a post are left alone.
 */
export const MANAGED_TAG_NAMES = [...Object.values(CATEGORY_LABELS), ...Object.values(STATUS_LABELS)];

export function topicThreadName(topic: TopicSummary): string {
    return capitalise(topic.title).slice(0, 100);
}

// ------------------------------------------------------------//

export function intakePanelMessage(): MessageContents {
    return {
        embeds: [
            CustomEmbed.from({
                title: 'Got an idea?',
                description: [
                    'Press the button below to send us a suggestion.',
                    '',
                    'Before it is posted, we will show you any existing suggestions that look like yours.',
                    'If one of them is what you meant, you can add your vote to it instead.',
                ].join('\n'),
            }),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Primary,
                        custom_id: CREATE_BUTTON_ID,
                        label: 'Make a suggestion',
                    },
                ],
            },
        ],
    };
}

/**
 * Sent privately to a member whose message was removed from the intake channel, with what they typed so it is not lost.
 */
export function typedInIntakeDirectMessage(typed_text: string): MessageContents {
    const intake_channel = Discord.channelMention(config.suggestions_intake_channel_id);

    const description = [
        `Your message in ${intake_channel} was removed. That channel is only for the suggestion button, so nobody can chat there, including staff.`,
        '',
        '**To make a suggestion:** press **Make a suggestion** in that channel and fill in the form.',
        `**To discuss a suggestion:** reply inside its topic in ${Discord.channelMention(config.suggestions_forum_channel_id)}.`,
    ];
    if (typed_text.length > 0) description.push('', '**What you wrote:**', typed_text.slice(0, 2000));

    return {
        embeds: [CustomEmbed.from({ title: 'Your message was removed', description: description.join('\n') })],
        components: [],
    };
}

/**
 * The short notice in the intake channel itself; it is removed again after a few seconds.
 */
export function typedInIntakeNotice(user_id: string): { content: string } {
    return {
        content: `${Discord.userMention(user_id)}, you can't send messages in this channel. Press **Make a suggestion** above instead.`,
    };
}

export function suggestionModal(): Discord.APIModalInteractionResponseCallbackData {
    return {
        custom_id: MODAL_ID,
        title: 'Make a suggestion',
        components: [
            {
                type: Discord.ComponentType.Label,
                label: 'What is it about?',
                component: {
                    type: Discord.ComponentType.StringSelect,
                    custom_id: MODAL_CATEGORY_FIELD,
                    min_values: 1,
                    max_values: 1,
                    required: true,
                    options: [
                        {
                            value: SuggestionCategory.product,
                            label: 'Products',
                            description: 'A new product, or a change to one we already sell',
                        },
                        {
                            value: SuggestionCategory.service,
                            label: 'Service',
                            description: 'The website, the Discord server, support or purchasing',
                        },
                        {
                            value: SuggestionCategory.other,
                            label: 'Something else',
                        },
                    ],
                },
            },
            {
                type: Discord.ComponentType.Label,
                label: 'Your suggestion in a few words',
                description: 'For example: Haze machine',
                component: {
                    type: Discord.ComponentType.TextInput,
                    custom_id: MODAL_TITLE_FIELD,
                    style: Discord.TextInputStyle.Short,
                    min_length: 4,
                    max_length: TITLE_MAX_LENGTH,
                    required: true,
                },
            },
            {
                type: Discord.ComponentType.Label,
                label: 'Details',
                description: 'Anything that helps us understand what you want',
                component: {
                    type: Discord.ComponentType.TextInput,
                    custom_id: MODAL_DETAILS_FIELD,
                    style: Discord.TextInputStyle.Paragraph,
                    max_length: DETAILS_MAX_LENGTH,
                    required: false,
                },
            },
        ],
    };
}

/**
 * Shown privately to a member whose suggestion looks like topics that already exist.
 */
export function duplicateCheckMessage(suggestion: StoredSuggestion, matches: TopicSummary[]): MessageContents {
    const match_lines = matches.map((topic, index) => {
        const facts = [timesAskedText(topic.timesAsked), `👍 ${topic.upvotes}`, STATUS_LABELS[topic.status]];
        const link = topic.forumThreadId ? ` · ${Discord.channelMention(topic.forumThreadId)}` : '';
        return `**${index + 1}. ${capitalise(topic.title)}**\n${facts.join(' · ')}${link}`;
    });

    return {
        embeds: [
            CustomEmbed.from({
                title: 'Has this been suggested already?',
                description: [
                    'These existing suggestions look similar to yours.',
                    'If one of them is what you meant, pick it and we will add your vote and your wording to it.',
                    '',
                    ...match_lines,
                ].join('\n'),
            }),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    ...matches.map((topic, index): Discord.APIButtonComponentWithCustomId => ({
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Primary,
                        custom_id: `${MATCH_BUTTON_ID}:${suggestion.id}:${topic.id}`,
                        label: `It's number ${index + 1}`,
                    })),
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Secondary,
                        custom_id: `${MATCH_BUTTON_ID}:${suggestion.id}:${MATCH_CHOICE_NEW}`,
                        label: 'Mine is different',
                    },
                ],
            },
        ],
    };
}

export function voteButtons(topic: TopicSummary): Discord.APIActionRowComponent<Discord.APIButtonComponent>[] {
    return [
        {
            type: Discord.ComponentType.ActionRow,
            components: [
                {
                    type: Discord.ComponentType.Button,
                    style: Discord.ButtonStyle.Success,
                    custom_id: `${VOTE_BUTTON_ID}:up`,
                    emoji: { name: '👍' },
                    label: `${topic.upvotes}`,
                },
                {
                    type: Discord.ComponentType.Button,
                    style: Discord.ButtonStyle.Danger,
                    custom_id: `${VOTE_BUTTON_ID}:down`,
                    emoji: { name: '👎' },
                    label: `${topic.downvotes}`,
                },
            ],
        },
    ];
}

function suggestionAuthorLine(suggestion: StoredSuggestion): string {
    return suggestion.authorDiscordId
        ? `@${suggestion.authorUsername} (${suggestion.authorDiscordId})`
        : `@${suggestion.authorUsername}`;
}

/**
 * The first message of a topic's forum post: the earliest suggestion, the totals and the vote buttons.
 */
export function topicMessage(topic: TopicSummary, first_suggestion: StoredSuggestion | null): MessageContents {
    const facts = [timesAskedText(topic.timesAsked), STATUS_LABELS[topic.status]];
    if (topic.product) facts.push(topic.product);

    return {
        embeds: [
            CustomEmbed.from({
                title: capitalise(topic.title),
                author: first_suggestion ? { name: suggestionAuthorLine(first_suggestion) } : undefined,
                description: first_suggestion?.content.slice(0, 4000),
                footer: { text: facts.join(' · ') },
            }),
        ],
        components: voteButtons(topic),
    };
}

/**
 * Posted inside a topic's forum post when another member asks for the same thing.
 */
export function additionalSuggestionMessage(suggestion: StoredSuggestion): MessageContents {
    const details = suggestion.content === suggestion.summary ? '' : `\n\n${suggestion.content}`;

    return {
        embeds: [
            CustomEmbed.from({
                author: { name: `${suggestionAuthorLine(suggestion)} also asked for this` },
                description: `**${suggestion.summary ?? ''}**${details}`.slice(0, 4000),
            }),
        ],
    };
}

// ------------------------------------------------------------//

/**
 * Posted once in the top contenders channel when a topic has gathered enough upvotes.
 */
export function topContenderMessage(topic: TopicSummary): MessageContents {
    const facts = [`👍 ${topic.upvotes}`, `👎 ${topic.downvotes}`, timesAskedText(topic.timesAsked)];
    facts.push(STATUS_LABELS[topic.status]);
    if (topic.product) facts.push(topic.product);

    return {
        embeds: [
            CustomEmbed.from({
                title: capitalise(topic.title),
                description: [
                    facts.join(' · '),
                    topic.forumThreadId ? Discord.channelMention(topic.forumThreadId) : '',
                ].join('\n'),
            }),
        ],
    };
}

export function statusChangedMessage(status: SuggestionStatus, staff_user_id: string): MessageContents {
    return {
        embeds: [
            CustomEmbed.from({
                description: `Status changed to **${STATUS_LABELS[status]}** by ${Discord.userMention(staff_user_id)}.`,
            }),
        ],
    };
}

/**
 * Left in a forum post whose topic was merged into another one.
 */
export function mergedAwayMessage(target_thread_id: string): MessageContents {
    return {
        embeds: [
            CustomEmbed.from({
                description: [
                    `This is the same request as ${Discord.channelMention(target_thread_id)}, so the two have been combined.`,
                    'Every suggestion and vote from here now counts there. This post is closed.',
                ].join('\n'),
            }),
        ],
    };
}

export function mergedInMessage(source_title: string, moved_suggestions: number): MessageContents {
    const suggestions_text = moved_suggestions === 1 ? '1 suggestion' : `${moved_suggestions} suggestions`;

    return {
        embeds: [
            CustomEmbed.from({
                description: `Combined with **${capitalise(source_title)}**: ${suggestions_text} and their votes were added here.`,
            }),
        ],
    };
}
