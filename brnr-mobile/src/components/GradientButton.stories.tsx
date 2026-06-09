import type { Meta, StoryObj } from '@storybook/react';
import { GradientButton } from './GradientButton';

const meta = {
  title: 'Components/GradientButton',
  component: GradientButton,
  args: {
    label: 'Start Chat',
    onPress: () => undefined,
  },
} satisfies Meta<typeof GradientButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Disabled: Story = {
  args: { disabled: true },
};

export const Loading: Story = {
  args: { loading: true },
};

export const LongLabel: Story = {
  args: { label: 'Connect to encrypted chat room' },
};
