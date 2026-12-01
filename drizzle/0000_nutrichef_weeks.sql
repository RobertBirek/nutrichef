CREATE TABLE `nutrichef_weeks` (
  `user_id` text NOT NULL,
  `week` text NOT NULL,
  `revision` integer NOT NULL,
  `state` text NOT NULL,
  PRIMARY KEY (`user_id`, `week`)
);
