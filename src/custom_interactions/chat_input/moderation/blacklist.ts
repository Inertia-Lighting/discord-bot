/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { addUserToBlacklistedUsersDatabase, findUserInBlacklistedUsersDatabase, removeUserFromBlacklistedUsersDatabase } from '@/lib/blacklist/index.js'
import { createNoteForUser } from '@/lib/notes/index.js'
import prisma from '@/lib/prisma_client.js'
import config from '@/utilities/bot_config.js'
import { ellipseString, getMarkdownFriendlyTimestamp } from '@/utilities/index.js'
import { sendToLoggingChannel } from '@/utilities/logging.js'

/* -------------------------------- Functions ------------------------------- */

/**
 * Check if the staff member is allowed to blacklist the potential user.
 */
async function isStaffMemberAllowedToBlacklistUser(
    guild: Discord.Guild,
    staff_member_id: string,
    discord_user_id: string,
): Promise<boolean> {
    if (!guild) throw new TypeError('`guild` was undefined');
    if (!staff_member_id) throw new TypeError('`staff_member_id` was undefined');
    if (!discord_user_id) throw new TypeError('`user_id` was undefined');

    /* don't let staff blacklist themselves */
    if (staff_member_id === discord_user_id) return false;

    /* check that the staff member exists in the guild */
    const staff_member = await guild.members.fetch(staff_member_id).catch(() => undefined);
    if (!staff_member) return false; // if the staff member somehow doesn't exist in the guild, don't allow them to blacklist users

    /* check if the user exists in the guild */
    const member_being_blacklisted = await guild.members.fetch(discord_user_id).catch(() => undefined);
    if (!member_being_blacklisted) return true; // assume that the user can be blacklisted since they don't exist in the guild

    /* check the role hierarchy since they exist in the guild */
    const staff_member_role_hierarchy_is_greater = staff_member.roles.highest.comparePositionTo(member_being_blacklisted.roles.highest) > 0;
    return staff_member_role_hierarchy_is_greater;
}

    /* -------------------------------------------------------------------------- */


async function blacklistAddSubcommand(
    interaction: Discord.CommandInteraction,
    user_id_to_add: Discord.Snowflake,
    reason: string,
): Promise<void> {
    if (!interaction.inCachedGuild()) return; // if the interaction did not originate from a cached guild, ignore it

    const db_user = await prisma.user.findFirst({
        where: {
            discordId: user_id_to_add
        }
    })
    if (!db_user) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'That discord user is not in the database, so they cannot be added to the blacklist.',
                }),
            ],
        });

        return;
    }

    const is_staff_member_allowed_to_blacklist_user = await isStaffMemberAllowedToBlacklistUser(interaction.guild, interaction.user.id, user_id_to_add);
    if (!is_staff_member_allowed_to_blacklist_user) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'You are not allowed to blacklist that user.',
                }),
            ],
        });

        return;
    }

    const is_user_already_blacklisted = await findUserInBlacklistedUsersDatabase('discord', user_id_to_add);
    if (is_user_already_blacklisted) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'That user is already blacklisted.',
                }),
            ],
        });

        return;
    }

    const was_user_added_to_blacklist = await addUserToBlacklistedUsersDatabase(db_user, {
        reason: reason,
        staff_member_id: interaction.user.id,
    });

    if (!was_user_added_to_blacklist) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'An error was encountered while trying to blacklist that user.',
                }),
            ],
        });

        return;
    }

    await sendToLoggingChannel(interaction.client, config.logging_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Red,
        title: 'Inertia Lighting | User Blacklist System',
        description: `${interaction.user} added ${Discord.userMention(db_user.discordId)} (${db_user.discordId}) to the blacklist.`,
        fields: [
            {
                name: 'Reason',
                value: ellipseString(Discord.escapeMarkdown(reason), 1024),
            },
        ],
    }));

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Blacklist System',
                },
                title: 'Added User to Blacklist',
                description: [
                    `Discord User: ${Discord.userMention(db_user.discordId)}; was added to the blacklist by ${Discord.userMention(interaction.user.id)}.`,
                ].join('\n'),
            }),
        ],
    });
}

async function blacklistRemoveSubcommand(
    interaction: Discord.CommandInteraction,
    user_id_to_remove: Discord.Snowflake,
    reason: string,
): Promise<void> {
    if (!interaction.inCachedGuild()) return; // if the interaction did not originate from a cached guild, ignore it

        const db_user = await prisma.user.findFirst({
        where: {
            discordId: user_id_to_remove
        }
    })
    if (!db_user) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'That discord user is not in the database, so they cannot be removed from the blacklist.',
                }),
            ],
        });

        return;
    }

    const is_staff_member_allowed_to_blacklist_user = await isStaffMemberAllowedToBlacklistUser(interaction.guild, interaction.user.id, user_id_to_remove);
    if (!is_staff_member_allowed_to_blacklist_user) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'You are not allowed to remove that user from the blacklist.',
                }),
            ],
        });

        return;
    }

    const db_user_blacklist_data = await findUserInBlacklistedUsersDatabase('discord', user_id_to_remove);
    if (!db_user_blacklist_data) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'That user is not blacklisted, so they cannot be removed from the blacklist.',
                }),
            ],
        });

        return;
    }

    const was_user_removed_from_blacklist = await removeUserFromBlacklistedUsersDatabase(db_user);
    if (!was_user_removed_from_blacklist) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Blacklist System',
                    },
                    description: 'An error was encountered while trying to remove that user from the blacklist.',
                }),
            ],
        });

        return;
    }

    /* the blacklist itself is gone now, so keep a note of why it was removed */
    await createNoteForUser(db_user, {
        note: `[SYSTEM]: Removed from the blacklist. Reason: ${reason} (was blacklisted for: ${db_user_blacklist_data.punishmentReason})`,
        staffId: interaction.user.id,
    });

    await sendToLoggingChannel(interaction.client, config.logging_channel_id, CustomEmbed.from({
        color: CustomEmbed.Color.Green,
        title: 'Inertia Lighting | User Blacklist System',
        description: `${interaction.user} removed ${Discord.userMention(db_user.discordId)} (${db_user.discordId}) from the blacklist.`,
        fields: [
            {
                name: 'Reason',
                value: ellipseString(Discord.escapeMarkdown(reason), 1024),
            },
            {
                name: 'Was blacklisted for',
                value: ellipseString(Discord.escapeMarkdown(db_user_blacklist_data.punishmentReason), 1024),
            },
        ],
    }));

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                title: 'Removed User From Blacklist',
                description: [
                    `Discord User: ${Discord.userMention(db_user.discordId)}; was removed from the blacklist by ${Discord.userMention(interaction.user.id)}.`,
                ].join('\n'),
            }),
        ],
    });
}

async function blacklistLookupSubcommand(
    interaction: Discord.CommandInteraction,
    user_id_type: 'discord' | 'roblox',
    user_id: string,
): Promise<void> {
    if (!interaction.inCachedGuild()) return; // if the interaction did not originate from a cached guild, ignore it

    const db_user_blacklist_data = await findUserInBlacklistedUsersDatabase(user_id_type, user_id);
    if (!db_user_blacklist_data) {
        await interaction.editReply({
            content: 'That user is not blacklisted.',
        });

        return;
    }

    const discord_friendly_timestamp = getMarkdownFriendlyTimestamp(db_user_blacklist_data.createdAt.getTime());

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                title: 'Blacklist Lookup',
                description: [
                    `**Discord:** \`${db_user_blacklist_data.punishedUser.discordId}\``,
                    `**Roblox:** \`${db_user_blacklist_data.punishedUser.robloxId}\``,
                    `**Staff Member:** \`${db_user_blacklist_data.staffUser.discordId}\``,
                    `**Epoch:** <t:${discord_friendly_timestamp}:R>`,
                    '**Reason:**',
                    '```',
                    Discord.escapeMarkdown(db_user_blacklist_data.punishmentReason),
                    '```',
                ].join('\n'),
            }),
        ],
    });
}

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'blacklist',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Used by staff to blacklist a user from using products.',
        options: [
            {
                name: 'add',
                description: 'Add a user to the blacklist.',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                options: [
                    {
                        name: 'user',
                        type: Discord.ApplicationCommandOptionType.User,
                        description: 'Who is getting blacklisted?',
                        required: true,
                    }, {
                        name: 'reason',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'Why are they getting blacklisted',
                        minLength: 1,
                        maxLength: 256,
                        required: true,
                    },
                ],
            }, {
                name: 'remove',
                description: 'Remove a user from the blacklist.',
                type: Discord.ApplicationCommandOptionType.Subcommand,
                options: [
                    {
                        name: 'user',
                        type: Discord.ApplicationCommandOptionType.User,
                        description: 'Who is getting removed from the blacklist?',
                        required: true,
                    }, {
                        name: 'reason',
                        type: Discord.ApplicationCommandOptionType.String,
                        description: 'Why are they getting removed from the blacklist?',
                        minLength: 1,
                        maxLength: 256,
                        required: true,
                    },
                ],
            }, {
                name: 'lookup',
                description: 'Lookup a user to see if they are blacklisted.',
                type: Discord.ApplicationCommandOptionType.SubcommandGroup,
                options: [
                    {
                        name: 'discord',
                        type: Discord.ApplicationCommandOptionType.Subcommand,
                        description: 'Lookup a Discord user.',
                        options: [
                            {
                                name: 'user',
                                type: Discord.ApplicationCommandOptionType.User,
                                description: 'Who are you looking up?',
                                required: true,
                            },
                        ],
                    }, {
                        name: 'roblox',
                        type: Discord.ApplicationCommandOptionType.Subcommand,
                        description: 'Lookup a Roblox user id.',
                        options: [
                            {
                                name: 'user-id',
                                type: Discord.ApplicationCommandOptionType.String,
                                description: 'Who are you looking up?',
                                required: true,
                            },
                        ],
                    },
                ],
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.CompanyManagement,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;
        if (!interaction.channel) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const sub_command_name = interaction.options.getSubcommand(true);
        const sub_command_group_name = interaction.options.getSubcommandGroup(false);

        /**
         * The nullish coalescing operator (`??`) is used here because sub command groups can be siblings with sub commands.
         * This will allow us to grab the first nested command whether it is a sub command or a sub command group.
         */
        switch (sub_command_group_name ?? sub_command_name) {
            case 'add': {
                /* `/blacklist add` */

                const user_to_add = interaction.options.getUser('user', true);
                const reason = interaction.options.getString('reason', true);

                await blacklistAddSubcommand(interaction, user_to_add.id, reason);

                break;
            }

            case 'remove': {
                /* `/blacklist remove` */

                const user_id_to_remove = interaction.options.getUser('user', true).id;
                const reason = interaction.options.getString('reason', true);

                await blacklistRemoveSubcommand(interaction, user_id_to_remove, reason);

                break;
            }

            case 'lookup': {
                /* `/blacklist lookup` */

                switch (sub_command_name) {
                    case 'discord': {
                        /* `/blacklist lookup discord` */

                        const user_to_lookup = interaction.options.getUser('user', true);

                        await blacklistLookupSubcommand(interaction, 'discord', user_to_lookup.id);

                        break;
                    }

                    case 'roblox': {
                        /* `/blacklist lookup roblox` */

                        const user_id_to_lookup = interaction.options.getString('user-id', true);

                        await blacklistLookupSubcommand(interaction, 'roblox', user_id_to_lookup);

                        break;
                    }

                    default: {
                        await interaction.editReply({
                            content: 'Unrecognized subcommand was provided for the `/blacklist lookup` subcommand group.',
                        });

                        break;
                    }
                }

                break;
            }

            default: {
                await interaction.editReply({
                    content: 'Unrecognized subcommand was provided for the `/blacklist` command.',
                });

                break;
            }
        }
    },
});
