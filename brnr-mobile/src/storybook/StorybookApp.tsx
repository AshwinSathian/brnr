import { start } from '@storybook/react-native';
import stories from '../../.storybook/storybook.requires';
import preview from '../../.storybook/preview';

const { StorybookUIRoot } = start({
  stories: () => stories,
  projectAnnotations: [preview],
  onDeviceUI: true,
});

export default StorybookUIRoot;
