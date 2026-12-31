/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { handleGiveawayCommand, suggestGiveaways } from '@/giveaways/commands.js'
import { max_description_length, max_prize_length, max_winners } from '@/giveaways/manage.js'

/* -------------------------------- Constants ------------------------------- */

const giveaway_option = {
    name: 'giveaway',
    type: Discord.ApplicationCommandOptionType.String,
    description: 'Which giveaway?',
    required: true,
    autocomplete: true,
} as const;

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'giveaway',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Runs giveaways. The staff website has more choices, such as products as a prize.',
        options: [
            {
                name: 'start',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Starts a giveaway.',
                options: [
                    { name: 'duration', type: Discord.ApplicationCommandOptionType.String, description: 'How long it runs, for example 30m, 12h, 7d or 1d 12h', required: true },
                    { name: 'winners', type: Discord.ApplicationCommandOptionType.Integer, description: 'How many people win', required: true, minValue: 1, maxValue: max_winners },
                    { name: 'prize', type: Discord.ApplicationCommandOptionType.String, description: 'What they win', required: true, maxLength: max_prize_length },
                    { name: 'description', type: Discord.ApplicationCommandOptionType.String, description: 'More about it', maxLength: max_description_length },
                    { name: 'channel', type: Discord.ApplicationCommandOptionType.Channel, description: 'Where it is announced, if not in this channel', channelTypes: [Discord.ChannelType.GuildText, Discord.ChannelType.GuildAnnouncement] },
                    { name: 'ping', type: Discord.ApplicationCommandOptionType.Role, description: 'Who gets a ping' },
                    { name: 'verified', type: Discord.ApplicationCommandOptionType.Boolean, description: 'Only for people with a linked Roblox account (yes, unless you say no)' },
                    { name: 'group', type: Discord.ApplicationCommandOptionType.Boolean, description: 'Only for people in our Roblox group (yes, unless you say no)' },
                ],
            },
            { name: 'list', type: Discord.ApplicationCommandOptionType.Subcommand, description: 'Shows the giveaways that are running or planned.' },
            { name: 'end', type: Discord.ApplicationCommandOptionType.Subcommand, description: 'Ends a giveaway now, and draws the winners.', options: [giveaway_option] },
            { name: 'delete', type: Discord.ApplicationCommandOptionType.Subcommand, description: 'Deletes a giveaway without winners.', options: [giveaway_option] },
            {
                name: 'reroll',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                description: 'Draws extra winners of a giveaway that is over.',
                options: [
                    giveaway_option,
                    { name: 'winners', type: Discord.ApplicationCommandOptionType.Integer, description: 'How many new winners, if not 1', minValue: 1, maxValue: 10 },
                ],
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CompanyManagement,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.inCachedGuild()) return;

        if (interaction.isAutocomplete()) await suggestGiveaways(interaction);
        else if (interaction.isChatInputCommand()) await handleGiveawayCommand(interaction);
    },
});
