/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

/* ------------------------------- Definition ------------------------------- */

/**
 * Edits the reply of an interaction to show one of the pages, with buttons to go through them.
 */
export async function replyWithPages(
    interaction: Discord.ChatInputCommandInteraction,
    pages: Discord.EmbedBuilder[],
): Promise<void> {
    if (pages.length < 2) {
        await interaction.editReply({ embeds: pages });

        return;
    }

    let page_index = 0;

    const bot_message = await interaction.editReply({
        embeds: [pages[page_index]],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Secondary,
                        customId: 'previous',
                        label: 'Previous',
                    }, {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Secondary,
                        customId: 'next',
                        label: 'Next',
                    }, {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Danger,
                        customId: 'stop',
                        label: 'Stop',
                    },
                ],
            },
        ],
    });

    /* the reply is ephemeral, so it can only be changed through the most recent interaction */
    let latest_interaction: Discord.ChatInputCommandInteraction | Discord.MessageComponentInteraction = interaction;

    const button_collector = bot_message.createMessageComponentCollector({
        filter: (button_interaction) => button_interaction.user.id === interaction.user.id,
        time: 5 * 60_000, // 5 minutes
    });

    button_collector.on('collect', async (button_interaction) => {
        button_collector.resetTimer();

        try {
            await button_interaction.deferUpdate();
            latest_interaction = button_interaction;

            if (button_interaction.customId === 'stop') {
                button_collector.stop();

                return;
            }

            const step = button_interaction.customId === 'next' ? 1 : -1;
            page_index = (page_index + step + pages.length) % pages.length;

            await button_interaction.editReply({ embeds: [pages[page_index]] });
        } catch (error) {
            console.trace(error);
        }
    });

    button_collector.on('end', async () => {
        await latest_interaction.deleteReply().catch(console.warn);
    });
}
