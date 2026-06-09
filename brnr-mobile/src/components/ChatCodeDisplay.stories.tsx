import type { Meta, StoryObj } from '@storybook/react';
import { ChatCodeDisplay } from './ChatCodeDisplay';

const meta = {
  title: 'Components/ChatCodeDisplay',
  component: ChatCodeDisplay,
  args: {
    chatId: 'abc123def456',
    onCopy: () => undefined,
  },
} satisfies Meta<typeof ChatCodeDisplay>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithShareAction: Story = {
  args: {
    chatId: 'xyz789pqr012',
    onCopy: () => undefined,
  },
};
