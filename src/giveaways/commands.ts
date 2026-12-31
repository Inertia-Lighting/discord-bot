/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { Giveaways } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import { ellipseString, getMarkdownFriendlyTimestamp } from '@/utilities/index.js'

import { createGiveaway, deleteGiveaway, endGiveaway, GiveawayProblem, rerollGiveaway } from './manage.js'
import { messageUrl } from './messages.js'

/* -------------------------------- Constants ------------------------------- */

const unit_ms: Record<string, number> = { s: 1_000, m: 60_000, h: 60 * 60_000, d: 24 * 60 * 60_000, w: 7 * 24 * 60 * 60_000 };

const problem_texts: Record<GiveawayProblem, string> = {
    'not-allowed': 'Only management can run giveaways.',
    'not-products': 'This giveaway gives products away, and only the Database role can do that.',
    staff: 'Your own Discord account is not verified with us yet. Verify it first.',
    gone: 'This giveaway does not exist, or it was taken down.',
    over: 'This giveaway is already over.',
    time: 'A giveaway takes at least 10 seconds and at most 90 days. For example: `30m`, `12h`, `7d` or `1d 12h`.',
    given: 'This winner already has the prize.',
    nobody: 'Nobody else who entered can win.',
    roblox: 'Roblox does not answer, so the new winner can\'t be checked. Try again in a minute.',
    discord: 'Discord refused the announcement. Check that I can send messages in that channel.',
};

/* -------------------------------- Functions ------------------------------- */

const answer = (description: string, color: number = CustomEmbed.Color.Green): Discord.InteractionEditReplyOptions => ({ embeds: [CustomEmbed.from({ color, description })] });
const explain = (problem: GiveawayProblem) => answer(problem_texts[problem], CustomEmbed.Color.Yellow);

/** Reads times such as "7d" and "1 day 12 hours". Returns null for anything else. */
function parseDuration(text: string): number | null {
    if (!/^\s*(\d{1,6}\s*[smhdw][a-z]*[\s,]*)+$/i.test(text)) return null;
    return [...text.matchAll(/(\d+)\s*([smhdw])/gi)].reduce((total, [, amount, unit]) => total + Number(amount) * unit_ms[unit.toLowerCase()], 0);
}

async function start(interaction: Discord.ChatInputCommandInteraction<'cached'>): Promise<void> {
    const duration = parseDuration(interaction.options.getString('duration', true));
    if (!duration) return void await interaction.editReply(explain('time'));

    const ping = interaction.options.getRole('ping');
    const result = await createGiveaway(interaction.client, interaction.member, {
        prize: interaction.options.getString('prize', true),
        description: interaction.options.getString('description') ?? '',
        winnerCount: interaction.options.getInteger('winners', true),
        channelId: (interaction.options.getChannel('channel') ?? { id: interaction.channelId }).id,
        mention: ping ? (ping.id === interaction.guildId ? 'everyone' : ping.id) : '',
        needsVerified: interaction.options.getBoolean('verified') ?? true,
        needsGroup: interaction.options.getBoolean('group') ?? interaction.options.getBoolean('verified') ?? true,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + duration),
        claimText: '',
        color: CustomEmbed.Color.Brand,
        buttonText: 'Enter',
        buttonEmoji: '🎉',
        prizeProducts: [],
        prizeChoose: 0,
        prizeTransferable: true,
        needsProducts: [],
        needsAnyProduct: false,
        withoutProducts: [],
        needsRoles: [],
        needsMemberDays: 0,
        allowsStaff: false,
    });
    if (result.problem) return void await interaction.editReply(explain(result.problem));

    const giveaway = await prisma.giveaways.findUniqueOrThrow({ where: { id: result.giveaway_id } });
    await interaction.editReply(answer(`The giveaway [has started](${messageUrl(giveaway)}). Products as a prize and more rules are on the staff website.`));
}

async function list(interaction: Discord.ChatInputCommandInteraction<'cached'>): Promise<void> {
    const giveaways = await prisma.giveaways.findMany({ where: { status: { not: 'ended' } }, orderBy: { endsAt: 'asc' }, take: 25, include: { _count: { select: { entries: true } } } });

    await interaction.editReply(answer(giveaways.map((giveaway) => {
        const prize = Discord.escapeMarkdown(ellipseString(giveaway.prize, 80));
        if (giveaway.status === 'scheduled') return `- **${prize}** starts <t:${getMarkdownFriendlyTimestamp(giveaway.startsAt.getTime())}:R>`;
        return `- [${prize}](${messageUrl(giveaway)}) ends <t:${getMarkdownFriendlyTimestamp(giveaway.endsAt.getTime())}:R>, ${giveaway._count.entries} entries, ${giveaway.winnerCount} winners`;
    }).join('\n') || 'There are no giveaways right now.'));
}

async function reroll(interaction: Discord.ChatInputCommandInteraction<'cached'> | Discord.MessageContextMenuCommandInteraction<'cached'>, giveaway_id: string, count: number): Promise<void> {
    const result = await rerollGiveaway(interaction.client, interaction.member, giveaway_id, { count, replaces: null });
    await interaction.editReply(result.problem ? explain(result.problem) : answer(`New winner${result.winners.length > 1 ? 's' : ''}: ${result.winners.map((id) => Discord.userMention(id)).join(', ')}. To take the prize from an earlier winner, use the staff website.`));
}

/* ------------------------------- Definition ------------------------------- */

export async function handleGiveawayCommand(interaction: Discord.ChatInputCommandInteraction<'cached'>): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    const command = interaction.options.getSubcommand(true);
    if (command === 'start') return await start(interaction);
    if (command === 'list') return await list(interaction);

    const giveaway_id = interaction.options.getString('giveaway', true);
    if (command === 'reroll') return await reroll(interaction, giveaway_id, interaction.options.getInteger('winners') ?? 1);

    const { problem } = await (command === 'end' ? endGiveaway : deleteGiveaway)(interaction.client, interaction.member, giveaway_id);
    if (problem) return void await interaction.editReply(explain(problem));
    await interaction.editReply(answer(command === 'end' ? 'The winners are drawn now, and announced in a moment.' : 'The giveaway is deleted.'));
}

/** Suggests the giveaways that a command can be used on */
export async function suggestGiveaways(interaction: Discord.AutocompleteInteraction<'cached'>): Promise<void> {
    const status = ({ end: ['running'], delete: ['scheduled', 'running'], reroll: ['ended'] } as const)[interaction.options.getSubcommand(true)] as Giveaways['status'][] | undefined;
    const giveaways = await prisma.giveaways.findMany({
        where: { status: { in: status ?? [] }, prize: { contains: interaction.options.getFocused(), mode: 'insensitive' } },
        orderBy: { endsAt: 'desc' },
        take: 25,
    });

    await interaction.respond(giveaways.map(({ id, prize, endsAt }) => ({ name: `${ellipseString(prize, 80)} (${endsAt.toISOString().slice(0, 10)})`, value: id })));
}

/** Right-click on a giveaway, then Apps */
export async function rerollFromMessage(interaction: Discord.MessageContextMenuCommandInteraction<'cached'>): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    /* people also click on the message with the winners, which answers to the giveaway itself */
    const message_ids = [interaction.targetId, interaction.targetMessage.reference?.messageId].filter((id) => id !== undefined);
    const giveaway = await prisma.giveaways.findFirst({ where: { messageId: { in: message_ids } } });
    if (!giveaway) return void await interaction.editReply(answer('This message is not one of our giveaways.', CustomEmbed.Color.Yellow));
    if (giveaway.status !== 'ended') return void await interaction.editReply(answer('This giveaway is not over yet.', CustomEmbed.Color.Yellow));

    await reroll(interaction, giveaway.id, 1);
}
