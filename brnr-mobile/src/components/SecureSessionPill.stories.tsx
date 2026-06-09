import type { Meta, StoryObj } from '@storybook/react';
import { SecureSessionPill } from './SecureSessionPill';

const meta = {
  title: 'Components/SecureSessionPill',
  component: SecureSessionPill,
} satisfies Meta<typeof SecureSessionPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Secured: Story = {
  args: { variant: 'secured' },
};

export const Verifying: Story = {
  args: { variant: 'verifying' },
};

export const Unverified: Story = {
  args: { variant: 'unverified' },
};
