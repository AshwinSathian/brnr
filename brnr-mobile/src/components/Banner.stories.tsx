import type { Meta, StoryObj } from '@storybook/react';
import { Banner } from './Banner';

const meta = {
  title: 'Components/Banner',
  component: Banner,
  args: {
    text: 'Something happened that you should know about.',
  },
} satisfies Meta<typeof Banner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Info: Story = {
  args: { kind: 'info' },
};

export const Warning: Story = {
  args: { kind: 'warn' },
};

export const Error: Story = {
  args: { kind: 'error' },
};

export const WithAction: Story = {
  args: {
    kind: 'warn',
    text: 'Screenshot detected. Tap to dismiss.',
    onDismiss: () => undefined,
  },
};
