/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import { createHash } from 'node:crypto'

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { GiveawayEntries, Giveaways } from '@/lib/prisma/client.js'
import config from '@/utilities/bot_config.js'
import { getMarkdownFriendlyTimestamp } from '@/utilities/index.js'

import { describeNeeds, Entrant, findProductNames, group_url, listNames } from './eligibility.js'

/* -------------------------------- Constants ------------------------------- */

export const giveaway_component_id = 'giveaway_button';

const product_hub_url = 'https://product-hub.inertia.lighting/';

/* -------------------------------- Functions ------------------------------- */

function button(giveaway: Giveaways, action: string, label: string, style: Discord.ButtonStyle.Primary | Discord.ButtonStyle.Secondary | Discord.ButtonStyle.Success | Discord.ButtonStyle.Danger, emoji?: string) {
    return {
        type: Discord.ComponentType.Button as const,
        style,
        customId: `${giveaway_component_id}:${action}:${giveaway.id}`, // handled by `custom_interactions/button/giveaway_button.ts`
        label,
        ...(emoji && { emoji: Discord.parseEmoji(emoji) ?? undefined }),
    };
}

function row(...components: Discord.ActionRowData<Discord.MessageActionRowComponentData>['components'][number][]) {
    return { type: Discord.ComponentType.ActionRow as const, components };
}

const link = (label: string, url: string) => ({ type: Discord.ComponentType.Button as const, style: Discord.ButtonStyle.Link as const, label, url });

const mentions = (discord_ids: string[]) => discord_ids.map((discord_id) => Discord.userMention(discord_id)).join(', ');

export const isChoice = ({ prizeProducts, prizeChoose }: Giveaways) => prizeProducts.length > 0 && prizeChoose > 0;

export const messageUrl = ({ channelId, messageId }: Giveaways) => `https://discord.com/channels/${config.guild_id}/${channelId}/${messageId ?? ''}`;

/** Discord drops a second message with the same nonce, so nothing is announced twice when an answer got lost */
export function nonceOf(...parts: string[]): string {
    return createHash('sha256').update(parts.join(':')).digest('hex').slice(0, 24);
}

/** What is won, when that is a product of ours */
async function describePrize(giveaway: Giveaways): Promise<string[]> {
    const { prizeProducts, prizeChoose } = giveaway;
    if (prizeProducts.length < 1) return [];

    const names = await findProductNames(prizeProducts);
    if (!isChoice(giveaway)) return [`Each winner gets ${listNames(prizeProducts, names, 'and')} on their account.`];
    return [`Each winner chooses ${prizeChoose} of these: ${listNames(prizeProducts, names, 'or')}.`];
}

/* ------------------------------- Definition ------------------------------- */

/** The announcement in the channel. It changes when somebody enters, and when the winners are known. */
export async function announcementMessage(giveaway: Giveaways, entries: number, winners: Pick<GiveawayEntries, 'discordId' | 'givenAt'>[]): Promise<Discord.BaseMessageOptions> {
    const is_over = giveaway.status === 'ended';
    const ends_at = getMarkdownFriendlyTimestamp(giveaway.endsAt.getTime());
    const needs = describeNeeds(giveaway, await findProductNames([...giveaway.needsProducts, ...giveaway.withoutProducts]));

    const lines = [
        ...(giveaway.description ? [giveaway.description, ''] : []),
        ...await describePrize(giveaway).then((prize) => (prize.length > 0 ? [...prize, ''] : [])),
        `${is_over ? 'Ended' : 'Ends'}: <t:${ends_at}:R> (<t:${ends_at}:f>)`,
        `Hosted by: ${Discord.userMention(giveaway.hostDiscordId)}`,
        `Entries: **${entries}**`,
        `Winners: ${is_over ? mentions(winners.map(({ discordId }) => discordId)) || 'nobody' : `**${giveaway.winnerCount}**`}`,
        ...(!is_over && needs.length > 0 ? ['', '**To enter:**', ...needs.map((need) => `- ${need}`)] : []),
    ];

    return {
        embeds: [
            CustomEmbed.from({
                color: is_over ? CustomEmbed.Color.Gray : giveaway.color,
                title: giveaway.prize,
                description: lines.join('\n'),
                timestamp: giveaway.endsAt.toISOString(),
            }),
        ],
        components: [
            is_over ? row(
                ...(isChoice(giveaway) && winners.some(({ givenAt }) => !givenAt) ? [button(giveaway, 'claim', 'Choose your prize', Discord.ButtonStyle.Success)] : []),
                button(giveaway, 'summary', 'Giveaway summary', Discord.ButtonStyle.Secondary),
            ) : row(button(giveaway, 'enter', giveaway.buttonText, Discord.ButtonStyle.Primary, giveaway.buttonEmoji)),
        ],
    };
}

/** Who gets a ping when a giveaway starts */
export function pingOf({ mention }: Giveaways): Pick<Discord.MessageCreateOptions, 'content' | 'allowedMentions'> {
    if (!mention) return { allowedMentions: { parse: [] } };
    if (mention === 'everyone' || mention === 'here') return { content: `@${mention}`, allowedMentions: { parse: ['everyone'] } };
    return { content: Discord.roleMention(mention), allowedMentions: { roles: [mention] } };
}

/** How winners get their prize */
function howToClaim(giveaway: Giveaways): string {
    if (isChoice(giveaway)) return 'Press the button below to choose your prize.';
    if (giveaway.prizeProducts.length > 0) return 'It is already on your account, so there is nothing you have to do.';
    return giveaway.claimText || `Open a support ticket in <#${config.support_information_channel_id}> to get it.`;
}

export function winnersMessage(giveaway: Giveaways, winners: string[]): Discord.MessageCreateOptions {
    const prize = Discord.escapeMarkdown(giveaway.prize);

    return {
        content: winners.length > 0 ? `Congratulations ${mentions(winners)}! You won **${prize}**. ${howToClaim(giveaway)}` : `Nobody won **${prize}**, because nobody who can win it entered.`,
        components: winners.length > 0 && isChoice(giveaway) ? [row(button(giveaway, 'claim', 'Choose your prize', Discord.ButtonStyle.Success))] : [],
        allowedMentions: { users: winners },
        ...(giveaway.messageId && { reply: { messageReference: giveaway.messageId, failIfNotExists: false } }),
        nonce: nonceOf(giveaway.id, 'winners', ...winners.toSorted()),
        enforceNonce: true,
    };
}

export function winnerDirectMessage(giveaway: Giveaways, announcement_url: string): Discord.MessageCreateOptions {
    return {
        embeds: [
            CustomEmbed.from({
                color: giveaway.color,
                title: 'You won a giveaway!',
                description: [`You won **${Discord.escapeMarkdown(giveaway.prize)}**.`, '', isChoice(giveaway) ? 'Open the giveaway and press "Choose your prize".' : howToClaim(giveaway)].join('\n'),
            }),
        ],
        components: [row(link('Open the giveaway', announcement_url))],
    };
}

/* --------------------------- Only for one person -------------------------- */

type PrivateMessage = Pick<Discord.InteractionEditReplyOptions, 'embeds' | 'components' | 'files'>;

export function plainMessage(title: string, description: string, color: number = CustomEmbed.Color.Yellow): PrivateMessage {
    return { embeds: [CustomEmbed.from({ color, title, description })], components: [] };
}

const marks = new Map([[true, '✅'], [false, '❌'], [null, '❔']]);

/** Tells somebody what they still have to do before they can enter */
export function notYetMessage(giveaway: Giveaways, { user, needs }: Entrant): PrivateMessage {
    const must_link = giveaway.needsVerified && !user;
    const needs_group = needs.some(({ fix, met }) => met === false && fix?.includes(group_url));

    return {
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Yellow,
                title: must_link ? 'Link your Roblox account first' : 'You can\'t enter yet',
                description: must_link ? [
                    'We don\'t know your Roblox account yet. You only have to do this once:',
                    '',
                    '1. Open our Product Hub on Roblox. It shows you a code.',
                    '2. Come back here, type `/verify` and add that code.',
                    '3. Press "Check again".',
                    ...(giveaway.needsGroup ? ['', `You also have to be in [our Roblox group](${group_url}).`] : []),
                ].join('\n') : needs.map(({ text, met, fix }) => `${marks.get(met)} ${text}${met === false && fix ? `\n${fix}` : ''}`).join('\n'),
            }),
        ],
        components: [row(
            button(giveaway, 'enter', 'Check again', Discord.ButtonStyle.Success),
            ...(must_link ? [link('Product Hub', product_hub_url)] : []),
            ...(needs_group ? [link('Our Roblox group', group_url)] : []),
        )],
    };
}

export function confirmAccountMessage(giveaway: Giveaways, account: { id: string, name?: string, picture?: string }): PrivateMessage {
    return {
        embeds: [
            CustomEmbed.from({
                title: 'Is this your Roblox account?',
                description: [
                    `**[${Discord.escapeMarkdown(account.name ?? `Roblox user ${account.id}`)}](https://www.roblox.com/users/${account.id}/profile)**`,
                    '',
                    giveaway.prizeProducts.length > 0 ? 'If you win, the prize goes to this account.' : 'You enter the giveaway with this account.',
                ].join('\n'),
                ...(account.picture && { thumbnail: { url: account.picture } }),
            }),
        ],
        components: [row(
            button(giveaway, 'yes', 'Yes, enter', Discord.ButtonStyle.Success),
            button(giveaway, 'no', 'No, it is not', Discord.ButtonStyle.Secondary),
        )],
    };
}

export function wrongAccountMessage(): PrivateMessage {
    return plainMessage('Let\'s fix your account first', [
        'You did not enter the giveaway.',
        '',
        `Open an "Account Recovery" ticket in <#${config.support_information_channel_id}>, and our staff link the right Roblox account. After that you can enter.`,
    ].join('\n'));
}

export function enteredMessage(giveaway: Giveaways, is_new: boolean, needs: Entrant['needs']): PrivateMessage {
    const ends_at = getMarkdownFriendlyTimestamp(giveaway.endsAt.getTime());
    const can_not_check = needs.some(({ met }) => met === null);

    return {
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                title: is_new ? 'You are in!' : 'You already entered',
                description: [
                    `The winners are drawn <t:${ends_at}:R>. We check everything again then, so make sure that you can still enter at that time.`,
                    ...(can_not_check ? ['', `Roblox did not tell us whether you are in [our group](${group_url}). Make sure that you are, or you can't win.`] : []),
                ].join('\n'),
            }),
        ],
        components: [row(button(giveaway, 'leave', 'Leave giveaway', Discord.ButtonStyle.Danger))],
    };
}

export async function summaryMessage(giveaway: Giveaways, entries: GiveawayEntries[]): Promise<PrivateMessage> {
    const winners = entries.filter(({ wonAt, replacedAt }) => wonAt && !replacedAt);
    const ended_at = getMarkdownFriendlyTimestamp(giveaway.endsAt.getTime());

    return {
        embeds: [
            CustomEmbed.from({
                title: giveaway.prize,
                description: [
                    ...await describePrize(giveaway),
                    `Ended: <t:${ended_at}:f>`,
                    `Hosted by: ${Discord.userMention(giveaway.hostDiscordId)}`,
                    `Entries: **${entries.length}**`,
                    `Winners: ${mentions(winners.map(({ discordId }) => discordId)) || 'nobody'}`,
                ].join('\n'),
            }),
        ],
        components: [],
        files: entries.length > 0 ? [{ name: 'entries.txt', attachment: Buffer.from(entries.map(({ discordName }) => discordName).join('\n'), 'utf8') }] : [],
    };
}

/** Lets a winner choose. The products are named by their place in the list, because there is little room in a button. */
export function choosePrizeMessage(giveaway: Giveaways, choices: string[], names: Map<string, string>): PrivateMessage {
    const most = Math.min(giveaway.prizeChoose, choices.length);

    return {
        embeds: [
            CustomEmbed.from({
                title: most === 1 ? 'Choose your product' : `Choose ${most} products`,
                description: 'Products that you already have are not listed.',
            }),
        ],
        components: [row({
            type: Discord.ComponentType.StringSelect as const,
            customId: `${giveaway_component_id}:pick:${giveaway.id}`,
            placeholder: most === 1 ? 'Choose a product' : `Choose ${most} products`,
            minValues: most,
            maxValues: most,
            options: choices.map((code) => ({ label: names.get(code) ?? code, value: `${giveaway.prizeProducts.indexOf(code)}` })),
        })],
    };
}

export function confirmPrizeMessage(giveaway: Giveaways, codes: string[], names: Map<string, string>): PrivateMessage {
    const places = codes.map((code) => giveaway.prizeProducts.indexOf(code)).join(',');

    return {
        embeds: [
            CustomEmbed.from({ title: `Do you want ${listNames(codes, names, 'and')}?`, description: 'You can\'t change this afterwards.' }),
        ],
        components: [row(
            { ...button(giveaway, 'take', 'Yes, give it to me', Discord.ButtonStyle.Success), customId: `${giveaway_component_id}:take:${giveaway.id}:${places}` },
            button(giveaway, 'claim', 'Choose again', Discord.ButtonStyle.Secondary),
        )],
    };
}
