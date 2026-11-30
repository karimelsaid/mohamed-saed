import { Module } from '@nestjs/common';
import { AdminCalendarController } from './admin-calendar.controller.js';
import { AdminTasksController } from './admin-tasks.controller.js';
import { CalendarService } from './calendar.service.js';
import { TasksService } from './tasks.service.js';

@Module({
  controllers: [AdminTasksController, AdminCalendarController],
  providers: [TasksService, CalendarService],
  exports: [TasksService, CalendarService],
})
export class TasksModule {}
