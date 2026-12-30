/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'

/* -------------------------------- Constants ------------------------------- */

const links: Record<string, { label: string, description: string, url: string }> = {
    website: {
        label: 'Website',
        description: 'Check out our website!',
        url: 'https://inertia.lighting/',
    },
    products: {
        label: 'Products & Downloads',
        description: 'Check out our products and get to your downloads!',
        url: 'https://inertia.lighting/products',
    },
    product_hub: {
        label: 'Product Hub',
        description: 'Check out our Product Hub!',
        url: 'https://hub.inertia.lighting/',
    },
    demo_game: {
        label: 'Demo Game',
        description: 'You can try out our products from the demo game!',
        url: 'https://demo.inertia.lighting/',
    },
    guides: {
        label: 'Guides',
        description: 'Check out our official guides!',
        url: 'https://inertia.lighting/guides',
    },
};

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'link',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Get a link to our website, products, Product Hub, demo game or guides!',
        options: [
            {
                name: 'to',
                type: Discord.ApplicationCommandOptionType.String,
                description: 'Where do you want to go?',
                choices: Object.entries(links).map(([value, { label }]) => ({ name: label, value })),
                required: true,
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Public,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;

        const { label, description, url } = links[interaction.options.getString('to', true)];

        await interaction.reply({
            embeds: [
                CustomEmbed.from({
                    description,
                }),
            ],
            components: [
                {
                    type: Discord.ComponentType.ActionRow,
                    components: [
                        {
                            type: Discord.ComponentType.Button,
                            style: Discord.ButtonStyle.Link,
                            label,
                            url,
                        },
                    ],
                },
            ],
        });
    },
});
