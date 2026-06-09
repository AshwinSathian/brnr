import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { Text } from 'react-native';
import { GlassCard } from './GlassCard';

const meta = {
  title: 'Components/GlassCard',
  component: GlassCard,
  args: {
    children: <Text style={{ color: '#fff', padding: 16 }}>Card content goes here</Text>,
  },
} satisfies Meta<typeof GlassCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithLongContent: Story = {
  args: {
    children: (
      <Text style={{ color: '#fff', padding: 16 }}>
        Glass card with longer content to show how the container adapts to its children's size.
        Multiple lines of content are supported.
      </Text>
    ),
  },
};
