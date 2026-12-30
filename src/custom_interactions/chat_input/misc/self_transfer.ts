/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { productTransferHandler, transferableProductsAutocompleteHandler } from '@/common/handlers/index.js'
import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'self_transfer',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Transfer one of your products to another user',
        options: [
            {
                name: 'target',
                description: 'The user who gets the product, they have to confirm it',
                type: Discord.ApplicationCommandOptionType.User,
                required: true,
            },
            {
                name: 'product_code',
                description: 'The product to transfer',
                type: Discord.ApplicationCommandOptionType.String,
                autocomplete: true,
                required: true,
            },
            {
                name: 'reason',
                description: 'Reason',
                type: Discord.ApplicationCommandOptionType.String,
                minLength: 1,
                maxLength: 256,
                required: true,
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.inCachedGuild()) return;

        if (interaction.isAutocomplete()) {
            await transferableProductsAutocompleteHandler(interaction, interaction.user.id);

            return;
        }

        if (!interaction.isChatInputCommand()) return;

        await productTransferHandler(interaction, {
            from: interaction.user,
            to: interaction.options.getUser('target', true),
            product_code: interaction.options.getString('product_code', true),
            reason: interaction.options.getString('reason', true),
            is_self_transfer: true,
        });
    },
});
