import { setCreatorFields, errors } from '@strapi/utils';

import type { Core, Struct, UID, Data } from '@strapi/types';

import { ALLOWED_WEBHOOK_EVENTS, RELEASE_ACTION_MODEL_UID, RELEASE_MODEL_UID } from '../constants';
import type {
  GetReleases,
  CreateRelease,
  UpdateRelease,
  PublishRelease,
  GetRelease,
  Release,
  DeleteRelease,
} from '../../../shared/contracts/releases';
import type { ReleaseAction, ReleaseActionValidation } from '../../../shared/contracts/release-actions';
import type { UserInfo } from '../../../shared/types';
import {
  getService,
  getPublishOrderForContentTypes,
  getEntryValidation,
} from '../utils';

const createReleaseService = ({ strapi }: { strapi: Core.Strapi }) => {
  const dispatchWebhook = (
    event: string,
    { isPublished, release, error }: { isPublished: boolean; release?: any; error?: unknown }
  ) => {
    strapi.eventHub.emit(event, {
      isPublished,
      error,
      release,
    });
  };

  /**
   * Given a release id, it returns the actions formatted ready to be used to publish them.
   * We split them by contentType and type (publish/unpublish) and extract only the documentIds and locales.
   */
  const getFormattedActions = async (releaseId: Release['id']) => {
    const actions = (await strapi.db.query(RELEASE_ACTION_MODEL_UID).findMany({
      where: {
        release: {
          id: releaseId,
        },
      },
    })) as ReleaseAction[];

    if (actions.length === 0) {
      throw new errors.ValidationError('No entries to publish');
    }

    /**
     * We separate publish and unpublish actions, grouping them by contentType and extracting only their documentIds and locales.
     */
    const formattedActions: {
      [key: UID.ContentType]: {
        publish: { documentId: ReleaseAction['entryDocumentId']; locale?: string }[];
        unpublish: { documentId: ReleaseAction['entryDocumentId']; locale?: string }[];
      };
    } = {};

    for (const action of actions) {
      const contentTypeUid: UID.ContentType = action.contentType;

      if (!formattedActions[contentTypeUid]) {
        formattedActions[contentTypeUid] = {
          publish: [],
          unpublish: [],
        };
      }

      formattedActions[contentTypeUid][action.type].push({
        documentId: action.entryDocumentId,
        locale: action.locale,
      });
    }

    return formattedActions;
  };

  /**
   * Perform preflight validation check for a release before publishing.
   * This validates:
   * - Field validation for each entry (publish actions only)
   * - Review workflow stage requirements (publish actions only)
   * - Locale availability and validation (for i18n content types, publish actions only)
   *
   * Unpublish actions are always considered valid since they don't require
   * field validation or review stage checks.
   */
  const validateRelease = async (releaseId: Release['id']): Promise<{
    isValid: boolean;
    actionValidations: Array<{
      actionId: ReleaseAction['id'];
      contentType: ReleaseAction['contentType'];
      entryDocumentId: ReleaseAction['entryDocumentId'];
      locale?: string;
      type: ReleaseAction['type'];
      validation: ReleaseActionValidation;
    }>;
    summary: {
      total: number;
      ready: number;
      blocked: number;
    };
  }> => {
    const actions = (await strapi.db.query(RELEASE_ACTION_MODEL_UID).findMany({
      where: {
        release: {
          id: releaseId,
        },
      },
    })) as ReleaseAction[];

    if (actions.length === 0) {
      return {
        isValid: true,
        actionValidations: [],
        summary: { total: 0, ready: 0, blocked: 0 },
      };
    }

    const actionValidations = await Promise.all(
      actions.map(async (action) => {
        if (action.type === 'unpublish') {
          return {
            actionId: action.id,
            contentType: action.contentType,
            entryDocumentId: action.entryDocumentId,
            locale: action.locale,
            type: action.type,
            validation: {
              isValid: true,
              checks: [
                {
                  type: 'fields',
                  label: 'Unpublish action',
                  isValid: true,
                  message: 'Unpublish actions do not require validation.',
                },
              ],
            },
          };
        }

        const validation = await getEntryValidation(
          {
            contentType: action.contentType,
            documentId: action.entryDocumentId,
            locale: action.locale,
          },
          { strapi }
        );

        return {
          actionId: action.id,
          contentType: action.contentType,
          entryDocumentId: action.entryDocumentId,
          locale: action.locale,
          type: action.type,
          validation,
        };
      })
    );

    const ready = actionValidations.filter((av) => av.validation.isValid).length;
    const blocked = actionValidations.filter((av) => !av.validation.isValid).length;
    const isValid = blocked === 0;

    return {
      isValid,
      actionValidations,
      summary: {
        total: actions.length,
        ready,
        blocked,
      },
    };
  };

  return {
    async create(releaseData: CreateRelease.Request['body'], { user }: { user: UserInfo }) {
      const releaseWithCreatorFields = await setCreatorFields({ user })(releaseData);

      const {
        validatePendingReleasesLimit,
        validateUniqueNameForPendingRelease,
        validateScheduledAtIsLaterThanNow,
      } = getService('release-validation', { strapi });

      await Promise.all([
        validatePendingReleasesLimit(),
        validateUniqueNameForPendingRelease(releaseWithCreatorFields.name),
        validateScheduledAtIsLaterThanNow(releaseWithCreatorFields.scheduledAt),
      ]);

      const release = await strapi.db.query(RELEASE_MODEL_UID).create({
        data: {
          ...releaseWithCreatorFields,
          status: 'empty',
        },
      });

      if (releaseWithCreatorFields.scheduledAt) {
        const schedulingService = getService('scheduling', { strapi });

        await schedulingService.set(release.id, release.scheduledAt);
      }

      strapi.telemetry.send('didCreateContentRelease');

      return release;
    },

    async findOne(id: GetRelease.Request['params']['id'], query = {}) {
      const dbQuery = strapi.get('query-params').transform(RELEASE_MODEL_UID, query);
      const release = await strapi.db.query(RELEASE_MODEL_UID).findOne({
        ...dbQuery,
        where: { id },
      });

      return release;
    },

    findPage(query?: GetReleases.Request['query']) {
      const dbQuery = strapi.get('query-params').transform(RELEASE_MODEL_UID, query ?? {});

      return strapi.db.query(RELEASE_MODEL_UID).findPage({
        ...dbQuery,
        populate: {
          actions: {
            count: true,
          },
        },
      });
    },

    findMany(query?: any) {
      const dbQuery = strapi.get('query-params').transform(RELEASE_MODEL_UID, query ?? {});

      return strapi.db.query(RELEASE_MODEL_UID).findMany({
        ...dbQuery,
      });
    },

    async update(
      id: Data.ID,
      releaseData: UpdateRelease.Request['body'],
      { user }: { user: UserInfo }
    ) {
      const releaseWithCreatorFields = await setCreatorFields({ user, isEdition: true })(
        releaseData
      );

      const { validateUniqueNameForPendingRelease, validateScheduledAtIsLaterThanNow } = getService(
        'release-validation',
        { strapi }
      );

      await Promise.all([
        validateUniqueNameForPendingRelease(releaseWithCreatorFields.name, id),
        validateScheduledAtIsLaterThanNow(releaseWithCreatorFields.scheduledAt),
      ]);

      const release = await strapi.db.query(RELEASE_MODEL_UID).findOne({ where: { id } });

      if (!release) {
        throw new errors.NotFoundError(`No release found for id ${id}`);
      }

      if (release.releasedAt) {
        throw new errors.ValidationError('Release already published');
      }

      const updatedRelease = await strapi.db.query(RELEASE_MODEL_UID).update({
        where: { id },
        data: releaseWithCreatorFields,
      });

      const schedulingService = getService('scheduling', { strapi });

      if (releaseData.scheduledAt) {
        // set function always cancel the previous job if it exists, so we can call it directly
        await schedulingService.set(id, releaseData.scheduledAt);
      } else if (release.scheduledAt) {
        // When user don't send a scheduledAt and we have one on the release, means that user want to unschedule it
        schedulingService.cancel(id);
      }

      this.updateReleaseStatus(id);

      strapi.telemetry.send('didUpdateContentRelease');

      return updatedRelease;
    },

    async getAllComponents() {
      const contentManagerComponentsService = strapi
        .plugin('content-manager')
        .service('components');

      const components = await contentManagerComponentsService.findAllComponents();

      const componentsMap = components.reduce(
        (
          acc: { [key: Struct.ComponentSchema['uid']]: Struct.ComponentSchema },
          component: Struct.ComponentSchema
        ) => {
          acc[component.uid] = component;

          return acc;
        },
        {}
      );

      return componentsMap;
    },

    async delete(releaseId: DeleteRelease.Request['params']['id']) {
      const release: Release = await strapi.db.query(RELEASE_MODEL_UID).findOne({
        where: { id: releaseId },
        populate: {
          actions: {
            select: ['id'],
          },
        },
      });

      if (!release) {
        throw new errors.NotFoundError(`No release found for id ${releaseId}`);
      }

      if (release.releasedAt) {
        throw new errors.ValidationError('Release already published');
      }

      // Only delete the release and its actions is you in fact can delete all the actions and the release
      // Otherwise, if the transaction fails it throws an error
      await strapi.db.transaction(async () => {
        await strapi.db.query(RELEASE_ACTION_MODEL_UID).deleteMany({
          where: {
            id: {
              $in: release.actions.map((action) => action.id),
            },
          },
        });

        await strapi.db.query(RELEASE_MODEL_UID).delete({
          where: {
            id: releaseId,
          },
        });
      });

      if (release.scheduledAt) {
        const schedulingService = getService('scheduling', { strapi });
        await schedulingService.cancel(release.id);
      }

      strapi.telemetry.send('didDeleteContentRelease');

      return release;
    },

    async publish(releaseId: PublishRelease.Request['params']['id']) {
      const {
        release,
        error,
      }: { release: Pick<Release, 'id' | 'releasedAt' | 'status'> | null; error: unknown | null } =
        await strapi.db.transaction(async ({ trx }) => {
          /**
           * We lock the release in this transaction, so any other process trying to publish it will wait until this transaction is finished
           * In this transaction we don't care about rollback, becasue we want to persist the lock until the end and if it fails we want to change the release status to failed
           */
          const lockedRelease = (await strapi.db
            ?.queryBuilder(RELEASE_MODEL_UID)
            .where({ id: releaseId })
            .select(['id', 'name', 'releasedAt', 'status'])
            .first()
            .transacting(trx)
            .forUpdate()
            .execute()) as Pick<Release, 'id' | 'name' | 'releasedAt' | 'status'> | undefined;

          if (!lockedRelease) {
            throw new errors.NotFoundError(`No release found for id ${releaseId}`);
          }

          if (lockedRelease.releasedAt) {
            throw new errors.ValidationError('Release already published');
          }

          if (lockedRelease.status === 'failed') {
            throw new errors.ValidationError('Release failed to publish');
          }

          strapi.log.info(`[Content Releases] Starting to publish release ${lockedRelease.name}`);

          // ========== Preflight validation (before try-catch) ==========
          // This validation includes:
          // - Field validation for each entry
          // - Review workflow stage requirements
          // - Locale availability and validation (for i18n content types)
          //
          // If this fails, we throw a ValidationError directly (outside try-catch),
          // which will rollback the transaction and NOT mark the release as 'failed'.
          // This is intentional: preflight validation failures are recoverable
          // (user can fix the content and retry), so we should keep the
          // release status as 'blocked' (set by updateReleaseStatus).
          const validation = await validateRelease(releaseId);

          if (!validation.isValid) {
            const blockedCount = validation.summary.blocked;
            throw new errors.ValidationError(
              `Cannot publish: ${blockedCount} ${blockedCount === 1 ? 'entry' : 'entries'} failed validation. Please fix the validation issues before publishing.`
            );
          }

          // ========== Actual publish operation (in try-catch) ==========
          // Only errors during the actual publish/unpublish operations
          // (strapi.documents().publish/unpublish) should mark the release as 'failed'.
          // These are unrecoverable errors that need manual investigation.
          try {
            const formattedActions = await getFormattedActions(releaseId);

            // Publish content types in dependency order so that when entity A has a relation
            // to entity B, B is published first to keep this relation.
            const contentTypeUids = getPublishOrderForContentTypes(
              Object.keys(formattedActions) as UID.ContentType[],
              { strapi }
            );

            await strapi.db.transaction(async () => {
              for (const contentTypeUid of contentTypeUids) {
                const contentType = contentTypeUid as UID.ContentType;
                const { publish, unpublish } = formattedActions[contentType];

                await Promise.all([
                  ...publish.map((params) => strapi.documents(contentType).publish(params)),
                  ...unpublish.map((params) => strapi.documents(contentType).unpublish(params)),
                ]);
              }
            });

            const release = await strapi.db.query(RELEASE_MODEL_UID).update({
              where: {
                id: releaseId,
              },
              data: {
                status: 'done',
                releasedAt: new Date(),
              },
            });

            dispatchWebhook(ALLOWED_WEBHOOK_EVENTS.RELEASES_PUBLISH, {
              isPublished: true,
              release,
            });

            strapi.telemetry.send('didPublishContentRelease');

            return { release, error: null };
          } catch (error) {
            dispatchWebhook(ALLOWED_WEBHOOK_EVENTS.RELEASES_PUBLISH, {
              isPublished: false,
              error,
            });

            // We need to run the update in the same transaction because the release is locked
            await strapi.db
              ?.queryBuilder(RELEASE_MODEL_UID)
              .where({ id: releaseId })
              .update({
                status: 'failed',
              })
              .transacting(trx)
              .execute();

            // At this point, we don't want to throw the error because if that happen we rollback the change in the release status
            // We want to throw the error after the transaction is finished, so we return the error
            return {
              release: null,
              error,
            };
          }
        });

      // Now the first transaction is commited, we can safely throw the error if it exists
      if (error instanceof Error) {
        throw error;
      }

      return release;
    },

    /**
     * Perform preflight validation check for a release.
     * Returns detailed validation results for each action and a summary.
     * This is used by:
     * - publish() method to block publishing if validation fails
     * - updateReleaseStatus() to compute the release status
     * - validationCheck controller for frontend display
     */
    async validateRelease(releaseId: Release['id']) {
      return validateRelease(releaseId);
    },

    async updateReleaseStatus(releaseId: Release['id']) {
      const validation = await validateRelease(releaseId);

      const { total, blocked } = validation.summary;

      if (total > 0) {
        return strapi.db.query(RELEASE_MODEL_UID).update({
          where: {
            id: releaseId,
          },
          data: {
            status: blocked > 0 ? 'blocked' : 'ready',
          },
        });
      }

      return strapi.db.query(RELEASE_MODEL_UID).update({
        where: {
          id: releaseId,
        },
        data: {
          status: 'empty',
        },
      });
    },
  };
};

export type ReleaseService = ReturnType<typeof createReleaseService>;

export default createReleaseService;
