import * as React from 'react';

import { Box, Flex, Typography, Badge } from '@strapi/design-system';
import { CheckCircle, CrossCircle, WarningCircle } from '@strapi/icons';
import { useIntl } from 'react-intl';

import type { ReleaseValidationSummary } from '../../../shared/contracts/releases';

interface ValidationSummaryPanelProps {
  summary: ReleaseValidationSummary;
  isValid: boolean;
  isLoading: boolean;
}

const SummaryIcon = ({
  isValid,
  total,
}: {
  isValid: boolean;
  total: number;
}) => {
  if (total === 0) {
    return <WarningCircle width="2.4rem" height="2.4rem" fill="neutral400" />;
  }
  return isValid ? (
    <CheckCircle width="2.4rem" height="2.4rem" fill="success600" />
  ) : (
    <CrossCircle width="2.4rem" height="2.4rem" fill="danger600" />
  );
};

export const ValidationSummaryPanel = ({
  summary,
  isValid,
  isLoading,
}: ValidationSummaryPanelProps) => {
  const { formatMessage } = useIntl();

  if (isLoading) {
    return (
      <Box
        background="neutral100"
        padding={4}
        borderRadius="borderRadius"
        borderColor="neutral200"
        borderStyle="solid"
        borderWidth="1px"
      >
        <Flex gap={3} alignItems="center">
          <Typography textColor="neutral600">
            {formatMessage({
              id: 'content-releases.components.ValidationSummaryPanel.loading',
              defaultMessage: 'Checking validation status...',
            })}
          </Typography>
        </Flex>
      </Box>
    );
  }

  const hasEntries = summary.total > 0;
  const allReady = summary.blocked === 0 && hasEntries;

  return (
    <Box
      background={allReady ? 'success100' : hasEntries ? 'danger100' : 'neutral100'}
      padding={4}
      borderRadius="borderRadius"
      borderColor={allReady ? 'success200' : hasEntries ? 'danger200' : 'neutral200'}
      borderStyle="solid"
      borderWidth="1px"
    >
      <Flex gap={3} alignItems="flex-start">
        <SummaryIcon isValid={isValid} total={summary.total} />
        <Flex direction="column" gap={2} flex={1}>
          <Typography variant="epsilon" fontWeight="bold">
            {formatMessage({
              id: 'content-releases.components.ValidationSummaryPanel.title',
              defaultMessage: 'Release Validation Check',
            })}
          </Typography>
          <Typography textColor="neutral600">
            {!hasEntries
              ? formatMessage({
                  id: 'content-releases.components.ValidationSummaryPanel.no-entries',
                  defaultMessage: 'No entries in this release.',
                })
              : allReady
                ? formatMessage(
                    {
                      id: 'content-releases.components.ValidationSummaryPanel.all-ready',
                      defaultMessage:
                        'All {total} entries are ready for publishing.',
                    },
                    { total: summary.total }
                  )
                : formatMessage(
                    {
                      id: 'content-releases.components.ValidationSummaryPanel.some-blocked',
                      defaultMessage:
                        '{ready} out of {total} entries are ready. {blocked} {blocked, plural, one {entry} other {entries}} need attention.',
                    },
                    { ready: summary.ready, total: summary.total, blocked: summary.blocked }
                  )}
          </Typography>
          <Flex gap={2} wrap="wrap">
            <Badge
              backgroundColor={summary.total === 0 ? 'neutral100' : 'primary100'}
              textColor={summary.total === 0 ? 'neutral600' : 'primary700'}
            >
              {formatMessage(
                {
                  id: 'content-releases.components.ValidationSummaryPanel.total',
                  defaultMessage: 'Total: {count}',
                },
                { count: summary.total }
              )}
            </Badge>
            <Badge
              backgroundColor={summary.ready > 0 ? 'success100' : 'neutral100'}
              textColor={summary.ready > 0 ? 'success700' : 'neutral600'}
            >
              {formatMessage(
                {
                  id: 'content-releases.components.ValidationSummaryPanel.ready',
                  defaultMessage: 'Ready: {count}',
                },
                { count: summary.ready }
              )}
            </Badge>
            <Badge
              backgroundColor={summary.blocked > 0 ? 'danger100' : 'neutral100'}
              textColor={summary.blocked > 0 ? 'danger700' : 'neutral600'}
            >
              {formatMessage(
                {
                  id: 'content-releases.components.ValidationSummaryPanel.blocked',
                  defaultMessage: 'Blocked: {count}',
                },
                { count: summary.blocked }
              )}
            </Badge>
          </Flex>
        </Flex>
      </Flex>
    </Box>
  );
};
