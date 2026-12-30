/* -------------------------------------------------------------------------- */
/*            Copyright (c) Inertia Lighting, Some Rights Reserved            */
/* -------------------------------------------------------------------------- */

/* ------------------------------ Dependencies ------------------------------ */

import * as Discord from 'discord.js'

import { replyWithPages } from '@/common/handlers/index.js'
import { CustomInteraction, CustomInteractionAccessLevel, CustomInteractionRunContext } from '@/common/managers/custom_interactions_manager.js'
import { CustomEmbed } from '@/common/message.js'
import { createNoteForUser, lookupNoteForUser, lookupNotesForUser, purgeNotesFromUser, removeNoteFromUser, updateNoteForUser } from '@/lib/notes/index.js'
import { chunkArray, ellipseString, getMarkdownFriendlyTimestamp } from '@/utilities/index.js'

/* -------------------------------- Functions ------------------------------- */

async function manageNotesLookupSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const note_id = interaction.options.getString('note_id', true);

    const user_note = await lookupNoteForUser({
        id: note_id,
    });

    if (!user_note) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'I wasn\'t able to find the specified note in the database.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Notes',
                },
                description: [
                    `**Id** \`${user_note.id}\``,
                    `**Staff** ${Discord.userMention(user_note.staffUser.discordId)}`,
                    `**Member** ${Discord.userMention(user_note.notedUser.discordId)}`,
                    `**Date** <t:${getMarkdownFriendlyTimestamp(user_note.createdAt.getTime())}:f>`,
                    '**Content**',
                    '```',
                    `${ellipseString(Discord.escapeMarkdown(user_note.note), 512)}`,
                    '```',
                ].join('\n'),
            }),
        ],
    }).catch(console.warn);
}

async function manageNotesForSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const user = interaction.options.getUser('user', true);

    const user_notes = await lookupNotesForUser({
        discordId: user.id,
    })

    if (user_notes.length === 0) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'I wasn\'t able to find any notes for that user.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    const sorted_user_notes = user_notes.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    await replyWithPages(interaction, chunkArray(sorted_user_notes, 5).map((user_notes_chunk) =>
        CustomEmbed.from({
            author: {
                icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                name: 'Inertia Lighting | User Notes',
            },
            description: user_notes_chunk.map(user_note =>
                [
                    `**Id** \`${user_note.id}\``,
                    `**Staff** ${Discord.userMention(user_note.staffUser.discordId)}`,
                    `**Member** ${Discord.userMention(user_note.notedUser.discordId)}`,
                    `**Date** <t:${getMarkdownFriendlyTimestamp(user_note.createdAt.getTime())}:f>`,
                    '**Content**',
                    '```',
                    `${ellipseString(Discord.escapeMarkdown(user_note.note), 250)}`,
                    '```',
                ].join('\n')
            ).join('\n'),
        })
    ));
}

async function manageNotesAddSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const user = interaction.options.getUser('user', true);
    const note = interaction.options.getString('note', true);

    const note_was_created_successfully = await createNoteForUser({
        discordId: user.id,
    }, {
        epoch: Date.now(),
        note: note,
        staffId: interaction.user.id,
    });

    if (!note_was_created_successfully) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'An error occurred while creating a note for the user.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Notes',
                },
                description: 'Successfully created note for user.',
            }),
        ],
    }).catch(console.warn);
}

async function manageNotesEditSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const note_id = interaction.options.getString('note_id', true);
    const note = interaction.options.getString('note', true);

    const note_in_database = await lookupNoteForUser({
        id: note_id,
    });

    if (!note_in_database) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'Unable to find specified note id in the database!',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    const successfully_updated_note = await updateNoteForUser({
        id: note_in_database.id,
        epoch: Date.now(),
        note: note,
        staff_member_id: interaction.user.id,
    });

    if (!successfully_updated_note) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'An error occurred while updating a note for the user.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Notes',
                },
                description: 'Successfully updated note for user.',
            }),
        ],
    }).catch(console.warn);
}

async function manageNotesRemoveSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const note_id = interaction.options.getString('note_id', true);

    const note_in_database = await lookupNoteForUser({
        id: note_id,
    });

    if (!note_in_database) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Yellow,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'That note ID was not found in the database!',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    const successfully_removed_note = await removeNoteFromUser({
        id: note_in_database.id,
    });

    if (!successfully_removed_note) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: 'An error occurred while removing a note for the user.',
                }),
            ],
        }).catch(console.warn);

        return;
    }

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Notes',
                },
                description: 'Successfully removed a note from user.',
            }),
        ],
    }).catch(console.warn);
}

async function manageNotesPurgeSubCommandHandler(
    interaction: Discord.ChatInputCommandInteraction,
) {
    if (!interaction.inCachedGuild()) return;
    if (!interaction.isChatInputCommand()) return;

    const user = interaction.options.getUser('user', true);

    const successfully_purged_notes = await purgeNotesFromUser({ discordId: user.id });

    if (!successfully_purged_notes) {
        await interaction.editReply({
            embeds: [
                CustomEmbed.from({
                    color: CustomEmbed.Color.Red,
                    author: {
                        icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                        name: 'Inertia Lighting | User Notes',
                    },
                    description: `An error occurred while removing all notes from ${Discord.userMention(user.id)}.`,
                }),
            ],
        }).catch(console.warn);

        return;
    }

    await interaction.editReply({
        embeds: [
            CustomEmbed.from({
                color: CustomEmbed.Color.Green,
                author: {
                    icon_url: `${interaction.client.user.displayAvatarURL({ forceStatic: false })}`,
                    name: 'Inertia Lighting | User Notes',
                },
                description: `Successfully removed all notes from ${Discord.userMention(user.id)}.`,
            }),
        ],
    }).catch(console.warn);
}

/* ------------------------------- Definition ------------------------------- */

export default new CustomInteraction({
    identifier: 'manage_user_notes',
    type: Discord.InteractionType.ApplicationCommand,
    data: {
        type: Discord.ApplicationCommandType.ChatInput,
        description: 'Used by staff to manage user notes.',
        options: [
            {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'lookup',
                description: 'Lookup a note by id.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.String,
                        name: 'note_id',
                        description: 'The id of the note to lookup.',
                        minLength: 1,
                        maxLength: 64,
                        required: true,
                    },
                ],
            }, {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'for',
                description: 'Find all notes for a user.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.User,
                        name: 'user',
                        description: 'The user to lookup notes for.',
                        required: true,
                    },
                ],
            }, {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'add',
                description: 'Add a note to a user.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.User,
                        name: 'user',
                        description: 'The user to add a note to.',
                        required: true,
                    }, {
                        type: Discord.ApplicationCommandOptionType.String,
                        name: 'note',
                        description: 'The note to add to the user.',
                        minLength: 1,
                        maxLength: 1024,
                        required: true,
                    },
                ],
            }, {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'edit',
                description: 'Edit a note for a user.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.String,
                        name: 'note_id',
                        description: 'The id of the note to edit.',
                        required: true,
                    }, {
                        type: Discord.ApplicationCommandOptionType.String,
                        name: 'note',
                        description: 'The new note to replace the old one with.',
                        minLength: 1,
                        maxLength: 1024,
                        required: true,
                    },
                ],
            }, {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'remove',
                description: 'Remove a note from a user.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.String,
                        name: 'note_id',
                        description: 'The id of the note to remove.',
                        required: true,
                    },
                ],
            }, {
                type: Discord.ApplicationCommandOptionType.Subcommand,
                name: 'purge',
                description: 'Purge all notes for a user.',
                options: [
                    {
                        type: Discord.ApplicationCommandOptionType.User,
                        name: 'user',
                        description: 'The user to purge notes for.',
                        required: true,
                    },
                ],
            },
        ],
    },
    metadata: {
        required_run_context: CustomInteractionRunContext.Guild,
        required_access_level: CustomInteractionAccessLevel.Staff,
    },
    handler: async (discord_client, interaction) => {
        if (!interaction.isChatInputCommand()) return;
        if (!interaction.inCachedGuild()) return;
        if (!interaction.channel) return;

        await interaction.deferReply({ flags: ['Ephemeral'] });

        const subcommand_name = interaction.options.getSubcommand(true);

        switch (subcommand_name) {
            case 'lookup': {
                await manageNotesLookupSubCommandHandler(interaction);

                break;
            }

            case 'for': {
                await manageNotesForSubCommandHandler(interaction);

                break;
            }

            case 'add': {
                await manageNotesAddSubCommandHandler(interaction);

                break;
            }

            case 'edit': {
                await manageNotesEditSubCommandHandler(interaction);

                break;
            }

            case 'remove': {
                await manageNotesRemoveSubCommandHandler(interaction);

                break;
            }

            case 'purge': {
                await manageNotesPurgeSubCommandHandler(interaction);

                break;
            }

            default: {
                throw new Error(`Unknown subcommand name: ${subcommand_name}`);
            }
        }
    },
});
