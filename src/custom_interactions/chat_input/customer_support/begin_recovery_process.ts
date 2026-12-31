/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { startRecoveryVerification } from '@/common/handlers/index.js'
import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { isCustomerService } from '@/utilities/permissions.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'begin_recovery_process',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Begin the process for account recovery.',
        options: [
            {
                name: 'user_id',
                type: Discord.ApplicationCommandOptionType.Integer,
                description: 'The Roblox Id of the member you would like to recover.',
                minValue: 1,
                required: true,
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CustomerService,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;
        if (!interaction.channel) return;

        await interaction.deferReply();
        const staff_member = interaction.member;
        const staff_member_is_permitted = isCustomerService(staff_member);
        if (!staff_member_is_permitted) {
            await interaction.editReply({
                embeds: [
                    CustomEmbed.from({
                        color: CustomEmbed.Color.Violet,
                        title: 'Inertia Lighting | Identity Manager',
                        description: 'You aren\'t allowed to use this command!',
                    }),
                ],
            });

            return;
        }
        const user_id = interaction.options.getInteger('user_id', true);
        await startRecoveryVerification(interaction, user_id.toString());
    },
});
