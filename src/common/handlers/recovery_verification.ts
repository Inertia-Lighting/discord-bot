/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomEmbed } from '@/common/message.js'
import config from '@/utilities/bot_config.js'
import { getMarkdownFriendlyTimestamp } from '@/utilities/index.js'
import { fetchRobloxUser, isInRobloxGroup, RobloxUser } from '@/utilities/roblox.js'

/* -------------------------------- Constants ------------------------------- */

const request_lifetime_ms = 60 * 60_000;

const group_url = `https://www.roblox.com/groups/${config.roblox_group_id}`;

export const recovery_check_button_id = 'recovery_check_button';

/**
 * What the owner of the Roblox account has to do with our Roblox group
 */
enum GroupAction {
    Join = 'join',
    Leave = 'leave',
}

/* -------------------------------- Functions ------------------------------- */

function profileUrl(roblox_id: string): string {
    return `https://www.roblox.com/users/${roblox_id}/profile`;
}

/* ------------------------------- Definition ------------------------------- */

/**
 * Asks the owner of a Roblox account to join our Roblox group, or to leave it if they are in it.
 * Only somebody who can sign in to the account can do that. Roblox no longer shows
 * profile descriptions to others, so a code on the profile can't be used for this.
 *
 * Everything that is needed for the check is part of the button itself,
 * so a check still works after the bot has been restarted.
 */
export async function startRecoveryVerification(
    interaction: Discord.ChatInputCommandInteraction,
    roblox_id: string,
): Promise<void> {
    let roblox_user: RobloxUser | undefined;
    let is_in_group: boolean;
    try {
        roblox_user = await fetchRobloxUser(roblox_id);
        is_in_group = roblox_user ? await isInRobloxGroup(roblox_id, config.roblox_group_id) : false;
    } catch (error) {
        console.trace(error);

        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    title: 'Inertia Lighting | Account Recovery',
                    description: 'Roblox did not answer, please try again in a minute.',
                }),
            ],
        });

        return;
    }

    if (!roblox_user) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    title: 'Inertia Lighting | Account Recovery',
                    description: `Roblox has no user with the id \`${roblox_id}\`.`,
                }),
            ],
        });

        return;
    }

    const action = is_in_group ? GroupAction.Leave : GroupAction.Join;

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                title: 'Awaiting verification',
                description: [
                    `Please prove that **${Discord.escapeMarkdown(roblox_user.name)}** is your Roblox account:`,
                    '',
                    `1. Sign in to Roblox as **${Discord.escapeMarkdown(roblox_user.name)}**.`,
                    action === GroupAction.Join ? (
                        `2. Join [our Roblox group](${group_url}).`
                    ) : (
                        `2. Leave [our Roblox group](${group_url}). You can join it again afterwards.`
                    ),
                    '3. Click "Check my account".',
                    '',
                    `This request expires <t:${getMarkdownFriendlyTimestamp(Date.now() + request_lifetime_ms)}:R>.`,
                ].join('\n'),
            }),
        ],
        components: [
            {
                type: Discord.ComponentType.ActionRow,
                components: [
                    {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Success,
                        customId: `${recovery_check_button_id}:${roblox_user.id}:${action}`, // handled by `custom_interactions/button/recovery_check_button.ts`
                        label: 'Check my account',
                    }, {
                        type: Discord.ComponentType.Button,
                        style: Discord.ButtonStyle.Link,
                        url: group_url,
                        label: 'Our Roblox group',
                    },
                ],
            },
        ],
    });
}

/**
 * Checks whether the Roblox account joined or left our group, after somebody clicked the button.
 */
export async function checkRecoveryVerification(
    interaction: Discord.ButtonInteraction,
): Promise<void> {
    await interaction.deferReply({ flags: ['Ephemeral'] });

    const [, roblox_id, action] = interaction.customId.split(':');
    if (!roblox_id || (action !== GroupAction.Join && action !== GroupAction.Leave)) throw new Error(`Invalid recovery button: ${interaction.customId}`);

    if (Date.now() > interaction.message.createdTimestamp + request_lifetime_ms) {
        await interaction.message.edit({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    title: 'Request expired',
                    description: 'The account was not verified in time. Please ask our support staff for a new request.',
                }),
            ],
            components: [],
        });
        await interaction.editReply({ content: 'This request has expired, please ask our support staff for a new one.' });

        return;
    }

    let is_in_group: boolean;
    try {
        is_in_group = await isInRobloxGroup(roblox_id, config.roblox_group_id);
    } catch (error) {
        console.trace(error);

        await interaction.editReply({ content: 'Roblox did not answer, please try again in a minute.' });

        return;
    }

    if (is_in_group !== (action === GroupAction.Join)) {
        await interaction.editReply({
            content: `That Roblox account has not ${action === GroupAction.Join ? 'joined' : 'left'} our group yet. If you just did it, wait a minute and click again.`,
        });

        return;
    }

    await interaction.message.edit({
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                title: 'Account verified',
                description: [
                    `Roblox account [${roblox_id}](${profileUrl(roblox_id)}) ${action === GroupAction.Join ? 'joined' : 'left'} our Roblox group after it was asked to.`,
                    'Please wait for a staff member to assist you.',
                ].join('\n'),
            }),
        ],
        components: [],
    });
    await interaction.editReply({ content: 'Your Roblox account is verified, please wait for a staff member.' });
}
