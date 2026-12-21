import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "#exceptions/http-exceptions";
import type { User as UserRow } from "#prisma/client";
import BotRepository from "#repositories/bot.repository";
import UserRepository from "#repositories/user.repository";
import type { MemberRole, User, UserId } from "#schemas/user.schema";

import DiscordService from "./discord.service";

const ACCEPTED_TEAM_MEMBERSHIP = 2;
const TEAM_ROLES = new Map<string, MemberRole>([
  ["admin", "ADMIN"],
  ["developer", "ADMIN"],
  ["read_only", "VIEWER"],
]);

export default class UserService {
  public static toUser(user: UserRow): User {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarUrl: DiscordService.avatarUrl(user.id, user.avatar),
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    };
  }

  private static async findById(id: UserId) {
    const user = await UserRepository.findById(id);
    if (user === null) throw new NotFoundException({ message: "User not found" });

    return user;
  }

  public static async getAll(): Promise<User[]> {
    const users = await UserRepository.findMany();

    return users.map((user) => this.toUser(user));
  }

  private static async findBotToken() {
    const bot = await BotRepository.findFirstIdAndToken();
    if (bot === null)
      throw new ConflictException({ message: "Register the bot before adding admins" });

    return bot.token;
  }

  public static async addMember(id: UserId, role: MemberRole): Promise<User> {
    if ((await UserRepository.findById(id)) !== null)
      throw new ConflictException({ message: "This Discord account can already log in" });

    const token = await this.findBotToken();
    const discordUser = await DiscordService.getUserById(token, id);
    if (discordUser.bot) throw new BadRequestException({ message: "A bot cannot be an admin" });

    const { username, global_name, avatar } = discordUser;
    const user = await UserRepository.create({
      id,
      username,
      displayName: global_name,
      avatar,
      role,
    });

    return this.toUser(user);
  }

  public static async addDiscordTeam(): Promise<User[]> {
    const members = await DiscordService.getTeamMembers(await this.findBotToken());
    if (members === null)
      throw new ConflictException({ message: "The bot does not belong to a Discord team" });

    const newMembers = members.flatMap(({ membership_state, role: teamRole, user }) => {
      const role = TEAM_ROLES.get(teamRole);
      if (membership_state !== ACCEPTED_TEAM_MEMBERSHIP || role === undefined || user.bot === true)
        return [];

      const { id, username, global_name, avatar } = user;

      return [{ id, username, displayName: global_name, avatar, role }];
    });

    const created = await UserRepository.createMembers(newMembers);

    return created.map((user) => this.toUser(user));
  }

  public static async changeRole(
    id: UserId,
    role: MemberRole,
  ): Promise<{ user: User; previousRole: UserRow["role"] }> {
    const previous = await this.findById(id);
    const user = await UserRepository.updateMemberRole(id, role);
    if (user === null) {
      throw new BadRequestException({
        message: "The owner keeps their role, hand the instance over instead",
      });
    }

    return { user: this.toUser(user), previousRole: previous.role };
  }

  public static async removeMember(id: UserId): Promise<User> {
    const user = await this.findById(id);
    if (!(await UserRepository.deleteMemberById(id)))
      throw new BadRequestException({ message: "The owner cannot be removed" });

    return this.toUser(user);
  }

  public static async transferOwnership(owner: UserRow, id: UserId): Promise<User[]> {
    const user = await this.findById(id);
    if (user.id === owner.id)
      throw new BadRequestException({ message: "This user is already the owner" });

    if (user.role === "VIEWER")
      throw new BadRequestException({
        message: "Make this viewer an admin before handing the instance over",
      });

    const transfer = await UserRepository.transferOwnership(owner.id, user.id);
    if (transfer === "not-owner")
      throw new ConflictException({ message: "You are no longer the owner" });
    if (transfer === "not-admin")
      throw new ConflictException({ message: "This member is no longer an admin" });

    return this.getAll();
  }
}
