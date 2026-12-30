# Ticket Priority System

## Overview

The ticket priority system adds comprehensive priority management to Discord support tickets with SLA tracking, reminders, and visual indicators.

## Features

### Priority Levels

| Priority | Emoji | SLA Time | Color | Use Case |
|----------|-------|----------|-------|----------|
| Low      | 🟢    | 24 hours | Green | General questions and non-urgent issues |
| Medium   | 🟡    | 8 hours  | Yellow | Issues affecting functionality |
| High     | 🔴    | 1 hour   | Red | Critical issues needing immediate attention |
| On Hold  | ⏸️    | No SLA   | Gray | Tickets paused pending user response or external dependencies |

### Key Functionality

1. **Automatic Default Priority**: All new tickets automatically start with Low priority (🟢)
2. **Visual Indicators**: Priority emoji appears in ticket channel names (e.g., `🟢-issues-123456789`)
3. **SLA Tracking**: Automatic deadline calculation based on priority level
4. **Enhanced Embeds**: Ticket embeds show priority information and SLA deadlines
5. **Reminders**: Tickets that wait too long for an answer are listed in the ticket reminder channel
6. **Answer Tracking**: Reminders stop when staff answer, and a new deadline starts when the customer replies

## Commands

### `/priority` Command

**Usage**: `/priority level:[low/medium/high/onhold]`

**Access**: Customer service and above

**Examples**:
- `/priority level:medium` - Sets ticket to medium priority (8 hours SLA)
- `/priority level:high` - Sets ticket to high priority (1 hour SLA)  
- `/priority level:onhold` - Sets ticket to on hold (no SLA, no reminders)
- `/priority level:low` - Sets ticket to low priority (24 hours SLA)

## How It Works

### Ticket Creation
1. User creates a support ticket
2. System automatically sets priority to Low (🟢)
3. Channel name is updated with priority emoji
4. Initial embed shows priority and SLA information

### Priority Changes
1. Staff use the `/priority` command
2. The channel is renamed with the new emoji. Discord allows two renames per 10 minutes, after that the rename happens a few minutes later
3. A new deadline is calculated, counted from now

### Reminders
1. The bot checks all tickets 2 minutes after it starts, and then every 10 minutes
2. Tickets past their deadline that still wait for staff are listed in one message in the reminder channel. Nobody is pinged
3. The reminder for a ticket is repeated after the response time of its priority: every 2 hours for high, every 8 hours for medium, every 24 hours for low
4. **On Hold tickets get no reminders**

### Who Has to Answer
1. A message from anybody but the ticket owner counts as an answer from staff, and stops the reminders
2. When the owner replies after that, the ticket waits for staff again with a new deadline
3. Answers that were sent while the bot was offline are found before a reminder is sent

## Implementation Details

### Database Schema
```sql
model TicketPriorities {
    id                  String        @id @default(cuid())
    channelId           String        @unique
    priority            TicketPriority @default(low)
    slaDeadline         DateTime
    lastStaffResponse   DateTime?
    escalationStarted   DateTime?
    escalationCount     Int           @default(0)
    createdAt           DateTime      @default(now())
    updatedAt           DateTime      @updatedAt
}

enum TicketPriority {
    low
    medium
    high
    onhold
}
```

### Channel Naming Convention
- **Without Priority**: `category-userid`
- **With Priority**: `emoji-category-userid`
- **Examples**:
  - `🟢-issues-123456789` (Low priority)
  - `🟡-recovery-987654321` (Medium priority)
  - `🔴-transactions-555666777` (High priority)
  - `⏸️-partners-444555666` (On Hold priority)

## Integration

### Existing Systems
- **Ticket Creation**: Seamlessly integrates with existing ticket flow
- **Ticket Closure**: Removes the priority data. Data of tickets whose channel no longer exists is removed at every check
- **Ticket Type Changes**: Preserves priority when changing ticket types
- **Permissions**: Respects existing permission system

## Configuration

`BOT_SUPPORT_TICKETS_SLA_CHANNEL_ID` is the channel that receives the reminders. Without it there are no reminders.
