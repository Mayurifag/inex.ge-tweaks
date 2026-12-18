export default {
  extends: ['stylelint-config-standard'],
  rules: {
    'at-rule-no-vendor-prefix': [true, { ignoreAtRules: ['-moz-document'] }],
    'selector-class-pattern': '^[a-z][a-z0-9]*(?:(?:--?|__)[a-z0-9]+)*$',
  },
};
