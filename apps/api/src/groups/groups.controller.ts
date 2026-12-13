import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { User } from '@splitwiser/shared';
import { AuthGuard } from '../common/auth.guard.js';
import { CurrentUser } from '../common/current-user.decorator.js';
import {
  GroupsService,
  type AddGroupMemberPayload,
  type CreateGroupPayload,
  type UpdateGroupPayload,
} from './groups.service.js';

@Controller('groups')
@UseGuards(AuthGuard)
export class GroupsController {
  constructor(@Inject(GroupsService) private readonly groupsService: GroupsService) {}

  @Get()
  async listGroups(
    @CurrentUser() user: User,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.groupsService.listGroupsForUser(user.id, includeArchived === 'true');
  }

  @Get('invitations')
  async listInvitations(@CurrentUser() user: User) {
    return this.groupsService.listInvitationsForUser(user.id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createGroup(@CurrentUser() user: User, @Body() body: CreateGroupPayload) {
    return this.groupsService.createGroup(user, body ?? {});
  }

  @Get(':groupId')
  async getGroupDetail(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Query('includeDeleted') includeDeleted?: string,
  ) {
    return this.groupsService.getGroupDetail(user, groupId, includeDeleted === 'true');
  }

  @Patch(':groupId')
  async updateGroup(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Body() body: UpdateGroupPayload,
  ) {
    return this.groupsService.updateGroup(user, groupId, body ?? {});
  }

  @Post(':groupId/archive')
  @HttpCode(HttpStatus.OK)
  async archiveGroup(@CurrentUser() user: User, @Param('groupId') groupId: string) {
    return this.groupsService.setGroupArchived(user, groupId, true);
  }

  @Post(':groupId/unarchive')
  @HttpCode(HttpStatus.OK)
  async unarchiveGroup(@CurrentUser() user: User, @Param('groupId') groupId: string) {
    return this.groupsService.setGroupArchived(user, groupId, false);
  }

  @Post(':groupId/invitations/accept')
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
  ) {
    return this.groupsService.acceptInvitation(user, groupId);
  }

  @Post(':groupId/invitations/decline')
  @HttpCode(HttpStatus.OK)
  async declineInvitation(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
  ) {
    return this.groupsService.declineInvitation(user, groupId);
  }

  @Post(':groupId/members')
  @HttpCode(HttpStatus.CREATED)
  async addMember(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Body() body: AddGroupMemberPayload,
  ) {
    return this.groupsService.addMember(user, groupId, body ?? {});
  }

  @Post(':groupId/members/:userId/resend-invite')
  @HttpCode(HttpStatus.OK)
  async resendInvite(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('userId') userId: string,
  ) {
    return this.groupsService.resendInvite(user, groupId, userId);
  }

  @Delete(':groupId/members/:userId')
  async removeMember(
    @CurrentUser() user: User,
    @Param('groupId') groupId: string,
    @Param('userId') userId: string,
  ) {
    return this.groupsService.removeMember(user, groupId, userId);
  }
}
