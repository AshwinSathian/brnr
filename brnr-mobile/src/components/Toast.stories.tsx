import type { Meta, StoryObj } from '@storybook/react';
import { Toast } from './Toast';

const meta = {
  title: 'Components/Toast',
  component: Toast,
} satisfies Meta<typeof Toast>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Info: Story = {
  args: { toast: { message: 'Something happened.', kind: 'info' } },
};

export const Success: Story = {
  args: { toast: { message: 'Message copied.', kind: 'success' } },
};

export const Warning: Story = {
  args: { toast: { message: 'Screenshot detected.', kind: 'warning' } },
};

export const Error: Story = {
  args: { toast: { message: "Couldn't send. Check your connection.", kind: 'error' } },
};

export const DefaultKind: Story = {
  args: { toast: { message: 'Default kind (info).' } },
};

export const Hidden: Story = {
  args: { toast: null },
};
