/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import { Giveaways } from '@/lib/prisma/client.js'
import prisma from '@/lib/prisma_client.js'
import { fetchRobloxPicture, fetchRobloxUser } from '@/utilities/roblox.js'

import { checkEntrant, findProductNames, listNames } from './eligibility.js'
import { givePrize, inTurn, refreshAnnouncement } from './lifecycle.js'
import { choosePrizeMessage, confirmAccountMessage, confirmPrizeMessage, enteredMessage, isChoice, notYetMessage, plainMessage, summaryMessage, wrongAccountMessage } from './messages.js'
import { showNewEntries } from './service.js'

/* ---------------------------------- Types --------------------------------- */

type GiveawayInteraction = Discord.ButtonInteraction<'cached'> | Discord.StringSelectMenuInteraction<'cached'>;

/* -------------------------------- Functions ------------------------------- */

const over_message = plainMessage('This giveaway is over', 'You can\'t enter or leave it anymore.');
const isOpen = ({ status, endsAt }: Giveaways) => status === 'running' && endsAt.getTime() > Date.now();

const findEntry = (giveaway: Giveaways, discord_id: string) => prisma.giveawayEntries.findUnique({ where: { giveawayId_discordId: { giveawayId: giveaway.id, discordId: discord_id } } });

async function enter(interaction: GiveawayInteraction, giveaway: Giveaways, is_confirmed: boolean): Promise<void> {
    if (!isOpen(giveaway)) return void await interaction.editReply(over_message);

    const entrant = await checkEntrant(giveaway, interaction.member);
    const is_new = !await findEntry(giveaway, interaction.user.id);
    if (!is_new && entrant.fits) return void await interaction.editReply(enteredMessage(giveaway, false, entrant.needs));
    if (!entrant.fits) return void await interaction.editReply(notYetMessage(giveaway, entrant));

    if (entrant.user && !is_confirmed) {
        const { robloxId } = entrant.user;
        /* a name and a picture are nice to have, the link to the profile always works */
        const [account, picture] = await Promise.all([
            fetchRobloxUser(robloxId).catch(() => undefined),
            fetchRobloxPicture(robloxId).catch(() => undefined),
        ]);
        return void await interaction.editReply(confirmAccountMessage(giveaway, { id: robloxId, name: account?.name, picture }));
    }

    await prisma.giveawayEntries.createMany({
        data: [{ giveawayId: giveaway.id, discordId: interaction.user.id, discordName: interaction.user.username, robloxId: entrant.user?.robloxId }],
        skipDuplicates: true, // two clicks at the same time
    });
    showNewEntries(giveaway.id);
    await interaction.editReply(enteredMessage(giveaway, true, entrant.needs));
}

async function leave(interaction: GiveawayInteraction, giveaway: Giveaways): Promise<void> {
    if (!isOpen(giveaway)) return void await interaction.editReply(over_message);

    await prisma.giveawayEntries.deleteMany({ where: { giveawayId: giveaway.id, discordId: interaction.user.id, wonAt: null } });
    showNewEntries(giveaway.id);
    await interaction.editReply(plainMessage('You left the giveaway', 'You can enter again until it ends.'));
}

async function showSummary(interaction: GiveawayInteraction, giveaway: Giveaways): Promise<void> {
    const entries = await prisma.giveawayEntries.findMany({ where: { giveawayId: giveaway.id }, orderBy: { createdAt: 'asc' } });
    await interaction.editReply(await summaryMessage(giveaway, entries));
}

/** Lets a winner choose a prize. `chosen` are places in the list of products, and nothing is given before `is_confirmed`. */
async function claim(interaction: GiveawayInteraction, giveaway: Giveaways, chosen: string[], is_confirmed: boolean): Promise<void> {
    const entry = await findEntry(giveaway, interaction.user.id);
    if (!isChoice(giveaway) || !entry?.wonAt || entry.replacedAt) return void await interaction.editReply(plainMessage('You did not win this giveaway', 'Better luck next time!'));

    const names = await findProductNames(giveaway.prizeProducts);
    if (entry.givenAt) return void await interaction.editReply(plainMessage('You already have your prize', `You chose ${listNames(entry.products, names, 'and') || 'nothing'}.`));

    const user = await prisma.user.findUnique({
        where: { discordId: interaction.user.id },
        select: { transactions: { select: { productCode: true } }, receivedPunishments: { where: { punishmentType: 'blacklist' }, select: { id: true }, take: 1 } },
    });
    if (!user || user.receivedPunishments.length > 0) return void await interaction.editReply(plainMessage('You can\'t get this prize', 'Open a support ticket if you think that this is wrong.'));

    const owned = new Set(user.transactions.map(({ productCode }) => productCode));
    const choices = giveaway.prizeProducts.filter((code) => !owned.has(code));
    if (choices.length < 1) return void await interaction.editReply(plainMessage('You already have all of these products', 'Open a support ticket, so our staff can help you.'));

    const codes = [...new Set(chosen)].map((place) => giveaway.prizeProducts[Number(place)]).filter((code) => choices.includes(code));
    if (codes.length !== Math.min(giveaway.prizeChoose, choices.length)) return void await interaction.editReply(choosePrizeMessage(giveaway, choices, names));
    if (!is_confirmed) return void await interaction.editReply(confirmPrizeMessage(giveaway, codes, names));

    const products = await inTurn(giveaway.id, () => givePrize(interaction.client, giveaway, entry, codes));
    if (!products) return void await interaction.editReply(plainMessage('This prize was already given', 'Open a support ticket if you think that this is wrong.'));

    await interaction.editReply(plainMessage('Enjoy your prize!', `${listNames(products, names, 'and')} ${products.length === 1 ? 'is' : 'are'} on your account now.`, CustomEmbed.Color.Green));
    await refreshAnnouncement(interaction.client, giveaway.id);
}

/* ------------------------------- Definition ------------------------------- */

/** Everything that people can press in a giveaway. The answer is only visible to them. */
export async function handleGiveawayComponent(interaction: GiveawayInteraction): Promise<void> {
    /* a button in our own private message changes that message, the ones in the channel get a new answer */
    if (interaction.message.flags.has(Discord.MessageFlags.Ephemeral)) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: ['Ephemeral'] });

    const [, action, giveaway_id, places = ''] = interaction.customId.split(':');
    const giveaway = await prisma.giveaways.findUnique({ where: { id: giveaway_id } });
    if (!giveaway) return void await interaction.editReply(plainMessage('This giveaway is gone', 'It was taken down.'));

    switch (action) {
        case 'enter': return await enter(interaction, giveaway, false);
        case 'yes': return await enter(interaction, giveaway, true);
        case 'no': return void await interaction.editReply(wrongAccountMessage());
        case 'leave': return await leave(interaction, giveaway);
        case 'summary': return await showSummary(interaction, giveaway);
        case 'claim': return await claim(interaction, giveaway, [], false);
        case 'pick': return await claim(interaction, giveaway, interaction.isStringSelectMenu() ? interaction.values : [], false);
        case 'take': return await claim(interaction, giveaway, places.split(','), true);
        default: throw new Error(`Unknown giveaway button: ${action}`);
    }
}
