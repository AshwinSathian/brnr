import type { Meta, StoryObj } from '@storybook/react';
import { StatusPill } from './StatusPill';

const meta = {
  title: 'Components/StatusPill',
  component: StatusPill,
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Disconnected: Story = {
  args: { status: 'disconnected' },
};

export const Connecting: Story = {
  args: { status: 'connecting' },
};

export const Connected: Story = {
  args: { status: 'connected' },
};

export const Error: Story = {
  args: { status: 'error' },
};
