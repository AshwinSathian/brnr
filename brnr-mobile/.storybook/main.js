/** @type {import('@storybook/react-native').StorybookConfig} */
const main = {
  stories: ['../src/components/**/*.stories.?(ts|tsx)'],
  addons: [
    '@storybook/addon-ondevice-notes',
    '@storybook/addon-ondevice-controls',
    '@storybook/addon-ondevice-backgrounds',
    '@storybook/addon-ondevice-actions',
  ],
};

module.exports = main;
